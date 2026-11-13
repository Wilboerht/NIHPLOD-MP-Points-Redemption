const nodeProcess = (globalThis as unknown as { process?: { env: Record<string, string> } })
  .process;
if (nodeProcess) nodeProcess.env.TZ = "Asia/Shanghai";
