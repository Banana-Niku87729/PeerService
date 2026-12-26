using System;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PeerLine;

static class Native
{
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("user32.dll")]
    public static extern bool AllowSetForegroundWindow(int pid);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")]
    public static extern bool DestroyIcon(IntPtr icon);
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    // タイトルバーを、画面のテーマに合わせる
    public static void SetDarkTitle(IntPtr hwnd, bool dark)
    {
        var on = dark ? 1 : 0;
        DwmSetWindowAttribute(hwnd, 20, ref on, 4);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct FLASHWINFO { public int size; public IntPtr hwnd; public int flags, count, timeout; }
    [DllImport("user32.dll")]
    static extern bool FlashWindowEx(ref FLASHWINFO info);

    // 前面に出るまで、タスクバーのボタンを光らせる
    public static void Flash(IntPtr hwnd)
    {
        var info = new FLASHWINFO { size = Marshal.SizeOf(typeof(FLASHWINFO)), hwnd = hwnd, flags = 2 | 12, count = 3 };
        FlashWindowEx(ref info);
    }

    // ----- タスクバーの未読バッジ -----
    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList3
    {
        void HrInit();
        void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h);
        void MarkFullscreenWindow(IntPtr h, bool on);
        void SetProgressValue(IntPtr h, ulong done, ulong total); void SetProgressState(IntPtr h, int state);
        void RegisterTab(IntPtr tab, IntPtr h); void UnregisterTab(IntPtr tab); void SetTabOrder(IntPtr tab, IntPtr before);
        void SetTabActive(IntPtr tab, IntPtr h, int flags);
        void ThumbBarAddButtons(IntPtr h, int n, IntPtr buttons); void ThumbBarUpdateButtons(IntPtr h, int n, IntPtr buttons);
        void ThumbBarSetImageList(IntPtr h, IntPtr list);
        void SetOverlayIcon(IntPtr h, IntPtr icon, [MarshalAs(UnmanagedType.LPWStr)] string? text);
    }
    [ComImport, Guid("56fdf344-fd6d-11d0-958a-006097c9a090")]
    class TaskbarList { }
    static ITaskbarList3? taskbar;

    public static void SetOverlay(IntPtr hwnd, IntPtr icon, string? text)
    {
        try
        {
            if (taskbar == null)
            {
                taskbar = (ITaskbarList3)new TaskbarList();
                taskbar.HrInit();
            }
            taskbar.SetOverlayIcon(hwnd, icon, text);
        }
        catch (COMException) { }
    }

    // ----- 通知 -----
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NOTIFYICONDATA
    {
        public int size; public IntPtr hwnd; public int id, flags, callback; public IntPtr icon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string tip;
        public int state, stateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string info;
        public int timeoutOrVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string title;
        public int infoFlags; public Guid guid; public IntPtr balloonIcon;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern bool Shell_NotifyIcon(int message, ref NOTIFYICONDATA data);

    // NotifyIcon.ShowBalloonTip は送った人のアイコンを付けられないので、直接呼ぶ。
    // 押されたときの BalloonTipClicked は、NotifyIcon のものがそのまま使える
    public static void ShowBalloon(NotifyIcon tray, string title, string text, Bitmap? picture)
    {
        const BindingFlags Hidden = BindingFlags.Instance | BindingFlags.NonPublic;
        if (typeof(NotifyIcon).GetField("window", Hidden)?.GetValue(tray) is not NativeWindow window ||
            typeof(NotifyIcon).GetField("id", Hidden)?.GetValue(tray) is not int id)
        {
            tray.ShowBalloonTip(5000, title, text, ToolTipIcon.None);
            return;
        }
        var icon = picture?.GetHicon() ?? IntPtr.Zero;
        var data = new NOTIFYICONDATA
        {
            size = Marshal.SizeOf(typeof(NOTIFYICONDATA)), hwnd = window.Handle, id = id, flags = 0x10,
            tip = "", info = Cut(text, 255), title = Cut(title, 63),
            // 音は画面側で鳴らす(NIIF_NOSOUND)。集中モードでは出さない(NIIF_RESPECT_QUIET_TIME)
            infoFlags = 0x10 | 0x80 | (icon != IntPtr.Zero ? 4 | 0x20 : 0), balloonIcon = icon,
        };
        Shell_NotifyIcon(1, ref data);
        if (icon != IntPtr.Zero) DestroyIcon(icon);
    }

    // 絵文字の途中で切らない
    static string Cut(string s, int max)
    {
        if (s.Length <= max) return s;
        return s.Substring(0, char.IsHighSurrogate(s[max - 2]) ? max - 2 : max - 1) + "…";
    }
}
