using System;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using Zoo.Update;

namespace Zoo.Launcher
{
    // Runs on the Windows .NET Framework, before .NET 10 can be loaded.
    internal static class RuntimeSetupDialog
    {
        internal static bool EnsureAvailable(string app)
        {
            Version required = RuntimePrerequisite.RequiredVersion(app);
            if (required == null || RuntimePrerequisite.IsAvailable(RuntimePrerequisite.GlobalRoot(), required)) return true;
            Application.EnableVisualStyles();
            using (Form dialog = Create(
                delegate { return RuntimePrerequisite.IsAvailable(RuntimePrerequisite.GlobalRoot(), required); },
                delegate { Process.Start(new ProcessStartInfo(RuntimePrerequisite.DownloadUrl) { UseShellExecute = true }); }))
                return dialog.ShowDialog() == DialogResult.OK;
        }

        internal static Form Create(Func<bool> detect, Action download)
        {
            var background = Color.FromArgb(25, 22, 18);
            var foreground = Color.FromArgb(239, 232, 222);
            var dialog = new Form {
                Text = "动物园 · 运行环境", ClientSize = new Size(520, 272),
                StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog,
                MaximizeBox = false, MinimizeBox = false, BackColor = background, ForeColor = foreground,
                Font = new Font("Microsoft YaHei UI", 10), AutoScaleMode = AutoScaleMode.Dpi
            };
            try { dialog.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            var heading = new Label { Text = "安装运行环境后继续", AutoSize = false,
                Location = new Point(28, 26), Size = new Size(460, 35), Font = new Font(dialog.Font.FontFamily, 18) };
            var description = new Label { Text = "伴侣需要 .NET 10 Runtime（Windows x64）。\n请在微软官网选择“.NET Runtime → Windows x64”。\n安装一次即可，无需下载 SDK。", AutoSize = false,
                Location = new Point(28, 78), Size = new Size(465, 76), ForeColor = Color.FromArgb(190, 178, 163) };
            var status = new Label { Text = "安装完成后，点击“重新检测”。", AutoSize = false,
                Location = new Point(28, 163), Size = new Size(465, 27), Font = new Font(dialog.Font.FontFamily, 9) };
            Button get = Button("前往微软下载 ↗", 28, 170);
            get.BackColor = Color.FromArgb(210, 170, 130); get.ForeColor = background;
            Button retry = Button("重新检测", 210, 136);
            Button close = Button("退出", 358, 134);
            get.Click += delegate {
                try { download(); status.Text = "安装完成后，返回这里重新检测。"; }
                catch { status.Text = "无法打开浏览器，请前往 dotnet.microsoft.com 下载。"; }
            };
            retry.Click += delegate {
                if (detect()) { dialog.DialogResult = DialogResult.OK; dialog.Close(); }
                else status.Text = "尚未检测到可用的 x64 .NET 10，请完成安装后重试。";
            };
            close.Click += delegate { dialog.DialogResult = DialogResult.Cancel; dialog.Close(); };
            dialog.CancelButton = close;
            dialog.Controls.AddRange(new Control[] { heading, description, status, get, retry, close });
            return dialog;
        }
        private static Button Button(string text, int left, int width)
        {
            var button = new Button { Text = text, Location = new Point(left, 211), Size = new Size(width, 36),
                FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(39, 34, 28), ForeColor = Color.FromArgb(239, 232, 222),
                UseVisualStyleBackColor = false };
            button.FlatAppearance.BorderColor = Color.FromArgb(88, 76, 62);
            return button;
        }
    }
}
