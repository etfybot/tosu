#include <Windows.h>
#include <napi.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <mutex>

namespace {

constexpr size_t max_keys = 7;
constexpr size_t max_events = 256;
constexpr wchar_t window_class[] = L"tosu.ManiaRawInput";

struct KeyState {
  bool pressed = false;
  uint32_t count = 0;
  bool ignore_until_release = false;
};

struct KeyEvent {
  DWORD posted_at;
  uint8_t key;
  bool pressed;
  uint32_t generation;
};

struct Events {
  std::array<KeyEvent, max_events> entries{};
  size_t end = 0;
  size_t size = 0;

  void push(KeyEvent event) {
    // ponytail: keep the latest 256 transitions during stalls; raise the
    // capacity if long sampling gaps must retain more history.
    entries[end] = event;
    end = (end + 1) % max_events;
    if (size < max_events) ++size;
  }

  const KeyEvent &operator[](size_t index) const {
    return entries[(end + max_events - size + index) % max_events];
  }
};

struct Snapshot {
  bool active;
  std::array<KeyState, max_keys> keys;
  Events events;
  DWORD sampled_at;
  uint32_t generation;
};

class ManiaRawInput {
  std::mutex mutex_;
  HANDLE thread_ = nullptr;
  HANDLE stop_ = nullptr;
  HANDLE changed_ = nullptr;
  HANDLE game_ = nullptr;
  DWORD pid_ = 0;
  uint32_t session_ = 0;
  uint32_t generation_ = 0;
  std::array<uint16_t, max_keys> codes_{};
  std::array<KeyState, max_keys> keys_{};
  Events events_;
  HWND foreground_ = nullptr;
  bool registered_ = false;
  bool requested_ = false;
  bool needs_baseline_ = true;
  ULONGLONG expires_ = 0;
  DWORD capture_after_ = 0;

  static thread_local ManiaRawInput *input_thread_;

  void reset_pressed() {
    if (!needs_baseline_) ++generation_;
    needs_baseline_ = true;
    for (auto &key : keys_) {
      key.pressed = false;
    }
  }

  bool refresh_foreground() {
    const HWND current = GetForegroundWindow();
    if (current == foreground_) return false;
    foreground_ = current;
    reset_pressed();
    return true;
  }

  DWORD capture_thread(ULONGLONG now) const {
    if (!requested_ || now >= expires_ || !game_ ||
        WaitForSingleObject(game_, 0) != WAIT_TIMEOUT) {
      return 0;
    }

    HWND hwnd = GetForegroundWindow();
    if (!hwnd || hwnd != foreground_) return 0;
    DWORD pid = 0;
    const DWORD thread = GetWindowThreadProcessId(hwnd, &pid);
    return pid == pid_ ? thread : 0;
  }

  void baseline_pressed(DWORD thread) {
    capture_after_ = static_cast<DWORD>(GetTickCount64());
    const HKL layout = GetKeyboardLayout(thread);
    // Raw Input make packets also carry typematic repeats. Seed only the
    // bound keys while the game still owns the foreground.
    for (size_t i = 0; i < codes_.size() && codes_[i]; ++i) {
      if (capture_thread(GetTickCount64()) != thread) return;
      const uint16_t code = codes_[i];
      const UINT scan = (code & 0xff) | ((code & 0x100) ? 0xe000 : 0);
      const UINT vk = MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, layout);
      keys_[i].ignore_until_release = vk && GetAsyncKeyState(vk) < 0;
    }
    needs_baseline_ = false;
  }

  void read_key(HRAWINPUT handle, DWORD posted_at) {
    std::lock_guard lock(mutex_);
    const auto now = GetTickCount64();
    // Raw Input carries no target PID. Drop events queued before capture began,
    // at a foreground transition, or during a stalled message loop.
    if (!registered_ || needs_baseline_ || !capture_thread(now) ||
        static_cast<int32_t>(posted_at - capture_after_) <= 0 ||
        static_cast<DWORD>(now) - posted_at > 100) {
      return;
    }

    RAWINPUT data{};
    UINT size = sizeof(data);
    const UINT read = GetRawInputData(handle, RID_INPUT, &data, &size, sizeof(RAWINPUTHEADER));
    if (read == static_cast<UINT>(-1) || read < sizeof(RAWINPUTHEADER) + sizeof(RAWKEYBOARD) ||
        data.header.dwType != RIM_TYPEKEYBOARD || !data.header.hDevice) {
      return;
    }

    const auto &key = data.data.keyboard;
    // Ignore E1 sequences, fake E0 Shift packets and scan-code overruns.
    if (key.MakeCode == 0 || key.MakeCode > 0x7f || (key.Flags & RI_KEY_E1) ||
        ((key.Flags & RI_KEY_E0) && (key.MakeCode == 0x2a || key.MakeCode == 0x36))) {
      return;
    }

    // Some keyboard drivers omit the extended flag from NumLock.
    const bool extended = (key.Flags & RI_KEY_E0) || (key.MakeCode == 0x45 && key.VKey == VK_NUMLOCK);
    const uint16_t code = key.MakeCode | (extended ? 0x100 : 0);
    const auto binding = std::find(codes_.begin(), codes_.end(), code);
    if (binding == codes_.end() || !capture_thread(GetTickCount64())) return;

    const auto index = static_cast<uint8_t>(binding - codes_.begin());
    auto &state = keys_[index];
    const bool pressed = (key.Flags & RI_KEY_BREAK) == 0;
    if (state.ignore_until_release) {
      state.ignore_until_release = pressed;
      return;
    }
    if (pressed == state.pressed) return;
    if (pressed && state.count != UINT32_MAX) ++state.count;
    state.pressed = pressed;
    events_.push({posted_at, index, pressed, generation_});
  }

  static LRESULT CALLBACK window_proc(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
    if (message == WM_INPUT) {
      input_thread_->read_key(reinterpret_cast<HRAWINPUT>(lparam), static_cast<DWORD>(GetMessageTime()));
    }
    return DefWindowProcW(hwnd, message, wparam, lparam);
  }

  static void CALLBACK foreground_changed(
      HWINEVENTHOOK, DWORD, HWND, LONG, LONG, DWORD, DWORD) {
    auto &input = *input_thread_;
    std::lock_guard lock(input.mutex_);
    // Reset even on a quick switch away and back to the same HWND.
    // Authorization is refreshed from the live foreground, since hook events are queued.
    input.reset_pressed();
  }

  void update_registration(HWND hwnd, bool capture) {
    if (capture == registered_) return;
    RAWINPUTDEVICE keyboard{0x01, 0x06, static_cast<DWORD>(capture ? RIDEV_INPUTSINK : RIDEV_REMOVE),
                             capture ? hwnd : nullptr};
    if (RegisterRawInputDevices(&keyboard, 1, sizeof(keyboard))) {
      registered_ = capture;
    }
  }

  DWORD update_window(HWND hwnd) {
    std::lock_guard lock(mutex_);
    const auto now = GetTickCount64();
    refresh_foreground();
    const DWORD thread = capture_thread(now);
    update_registration(hwnd, thread != 0);
    if (!thread) reset_pressed();
    if (thread && registered_ && needs_baseline_) baseline_pressed(thread);
    return thread ? static_cast<DWORD>(expires_ - now) : INFINITE;
  }

  void run() {
    input_thread_ = this;
    const HINSTANCE module = GetModuleHandleW(nullptr);
    WNDCLASSW window{};
    window.lpfnWndProc = window_proc;
    window.hInstance = module;
    window.lpszClassName = window_class;
    if (!RegisterClassW(&window)) return;

    HWND hwnd = CreateWindowExW(0, window_class, L"", 0, 0, 0, 0, 0,
                               HWND_MESSAGE, nullptr, module, nullptr);
    HWINEVENTHOOK hook = nullptr;
    if (hwnd) {
      hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND,
                             nullptr, foreground_changed, 0, 0, WINEVENT_OUTOFCONTEXT);
    }
    if (hook) {
      const HANDLE events[]{stop_, changed_};
      while (WaitForSingleObject(stop_, 0) == WAIT_TIMEOUT) {
        const DWORD timeout = update_window(hwnd);
        const DWORD result = MsgWaitForMultipleObjectsEx(2, events, timeout, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        if (result == WAIT_OBJECT_0 || result == WAIT_FAILED) break;
        if (result == WAIT_OBJECT_0 + 2) {
          MSG message{};
          if (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
            if (message.message == WM_QUIT) break;
            DispatchMessageW(&message);
          }
        }
      }
      {
        std::lock_guard lock(mutex_);
        update_registration(hwnd, false);
        registered_ = false;
      }
      UnhookWinEvent(hook);
    }
    if (hwnd) DestroyWindow(hwnd);
    UnregisterClassW(window_class, module);
  }

  static DWORD WINAPI run_thread(LPVOID state) {
    static_cast<ManiaRawInput *>(state)->run();
    return 0;
  }

  bool start() {
    if (thread_) return true;
    stop_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    changed_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (stop_ && changed_) thread_ = CreateThread(nullptr, 0, run_thread, this, 0, nullptr);
    if (!thread_) {
      if (stop_) CloseHandle(stop_);
      if (changed_) CloseHandle(changed_);
      stop_ = changed_ = nullptr;
    }
    return thread_ != nullptr;
  }

public:
  ~ManiaRawInput() {
    if (thread_) {
      SetEvent(stop_);
      WaitForSingleObject(thread_, INFINITE);
      CloseHandle(thread_);
      CloseHandle(stop_);
      CloseHandle(changed_);
    }
    if (game_) CloseHandle(game_);
  }

  Snapshot sample(DWORD pid, const std::array<uint16_t, max_keys> &codes,
                  uint32_t session, bool active, DWORD lease) {
    std::lock_guard lock(mutex_);
    const auto now = GetTickCount64();
    const bool reset = session != session_ || pid != pid_ || codes != codes_;
    if (reset) {
      session_ = session;
      codes_ = codes;
      keys_ = {};
      events_.size = 0;
    }
    if (game_ && (!active || pid != pid_)) {
      CloseHandle(game_);
      game_ = nullptr;
    }
    if (active && !game_) game_ = OpenProcess(SYNCHRONIZE, FALSE, pid);
    pid_ = pid;
    active = active && game_ && start();
    if (reset || active != requested_ || (requested_ && now >= expires_)) {
      reset_pressed();
      if (changed_) SetEvent(changed_);
    }
    requested_ = active;
    expires_ = active ? now + lease : 0;

    if (refresh_foreground() && changed_) SetEvent(changed_);
    const bool capturing = registered_ && !needs_baseline_ && capture_thread(now);
    if (!capturing) reset_pressed();
    // Valid events can still be pending when capture stops. Only a change of
    // session, PID, or bindings invalidates them.
    const Snapshot snapshot{capturing, keys_, events_, static_cast<DWORD>(now), generation_};
    events_.size = 0;
    return snapshot;
  }
};

thread_local ManiaRawInput *ManiaRawInput::input_thread_ = nullptr;

Napi::Value sample(const Napi::CallbackInfo &args) {
  const auto env = args.Env();
  if (args.Length() != 5 || !args[0].IsNumber() || !args[1].IsArray() ||
      !args[2].IsNumber() || !args[3].IsBoolean() || !args[4].IsNumber()) {
    return env.Null();
  }

  const auto bindings = args[1].As<Napi::Array>();
  const auto length = bindings.Length();
  std::array<uint16_t, max_keys> codes{};
  if (length != 4 && length != 7) return env.Null();
  for (uint32_t i = 0; i < length; ++i) {
    const auto entry = bindings.Get(i);
    if (!entry.IsNumber()) return env.Null();
    const auto code = entry.As<Napi::Number>().Uint32Value();
    const auto end = codes.begin() + i;
    if (code == 0 || code > 0x17f || std::find(codes.begin(), end, code) != end) {
      return env.Null();
    }
    codes[i] = static_cast<uint16_t>(code);
  }

  auto &input = *static_cast<ManiaRawInput *>(args.Data());
  const auto state = input.sample(args[0].As<Napi::Number>().Uint32Value(), codes,
                                  args[2].As<Napi::Number>().Uint32Value(),
                                  args[3].As<Napi::Boolean>().Value(),
                                  std::clamp(args[4].As<Napi::Number>().Uint32Value(), 100u, 1000u));
  auto keys = Napi::Array::New(env, length);
  for (uint32_t i = 0; i < length; ++i) {
    auto key = Napi::Object::New(env);
    key.Set("pressed", state.keys[i].pressed);
    key.Set("count", state.keys[i].count);
    keys.Set(i, key);
  }
  auto events = Napi::Array::New(env, state.events.size);
  for (uint32_t i = 0; i < state.events.size; ++i) {
    const auto &entry = state.events[i];
    auto event = Napi::Object::New(env);
    event.Set("key", entry.key);
    event.Set("pressed", entry.pressed);
    event.Set("ageMs", state.sampled_at - entry.posted_at);
    event.Set("visible", entry.generation == state.generation);
    events.Set(i, event);
  }
  auto result = Napi::Object::New(env);
  result.Set("active", state.active);
  result.Set("keys", keys);
  result.Set("events", events);
  result.Set("generation", state.generation);
  return result;
}

}  // namespace

void register_mania_raw_input(Napi::Env env, Napi::Object exports) {
  auto input = new ManiaRawInput();
  env.AddCleanupHook([](ManiaRawInput *state) { delete state; }, input);
  exports["sampleManiaRawInput"] = Napi::Function::New(env, sample, "sampleManiaRawInput", input);
}
