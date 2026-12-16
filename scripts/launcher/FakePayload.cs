using System;
using System.IO;
using System.Text;

// 仅供 test-launcher.mjs 编译，用可控退出行为验证外层启动器。
internal static class FakePayload
{
    private static int Main(string[] args)
    {
        string mode = Environment.GetEnvironmentVariable("FAKE_LAUNCH_MODE") ?? "normal-works";
        string tracePath = Environment.GetEnvironmentVariable("FAKE_LAUNCH_TRACE");
        bool noSandbox = false;
        string userData = "";
        foreach (string argument in args)
        {
            if (argument == "--no-sandbox") noSandbox = true;
            if (argument.StartsWith("--user-data-dir=", StringComparison.Ordinal))
            {
                userData = argument.Substring("--user-data-dir=".Length);
            }
        }

        if (!string.IsNullOrEmpty(tracePath))
        {
            string trace = mode + "|" + noSandbox + "|" + userData + "|"
                + Environment.GetEnvironmentVariable("TEMP") + "|"
                + Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE") + "|"
                + string.Join(" ", args) + "\n";
            File.AppendAllText(tracePath, trace, new UTF8Encoding(false));
        }

        bool shouldSignal = (mode == "normal-works")
            || (mode == "fallback-works" && noSandbox);
        if (!shouldSignal)
        {
            return unchecked((int)0xC0000005);
        }

        string readyPath = Environment.GetEnvironmentVariable("ASSIFT_LAUNCHER_READY_FILE");
        string token = Environment.GetEnvironmentVariable("ASSIFT_LAUNCHER_TOKEN");
        if (!string.IsNullOrEmpty(readyPath) && !string.IsNullOrEmpty(token))
        {
            File.WriteAllText(readyPath, token, new UTF8Encoding(false));
        }
        return 0;
    }
}