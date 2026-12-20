using Microsoft.UI.Xaml;

namespace RenpyDocFinder;

public partial class App : Application
{
    public static MainWindow? Shell { get; private set; }

    public App()
    {
        InitializeComponent();
        UnhandledException += OnUnhandledException;
    }

    private static void OnUnhandledException(object sender, Microsoft.UI.Xaml.UnhandledExceptionEventArgs e)
    {
        try
        {
            var log = System.IO.Path.Combine(AppContext.BaseDirectory, "crash.log");
            System.IO.File.AppendAllText(log, "[" + DateTime.Now.ToString("s") + "]\n" + e.Message + "\n" + e.Exception + "\n\n");
        }
        catch { /* 写日志失败不影响退出 */ }
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        Shell = new MainWindow();
        Shell.Activate();
    }
}
