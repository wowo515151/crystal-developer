# Hosted Chrome WebGPU environment probes

The default Chrome 158 headless probe at 5dcf63a, run 50717569839, observed a secure context and the WebGPU API but no adapter. No device, shader or compute result was obtained. Browser process exit, server closure and temporary directory removal were observed.

The explicit bundled SwiftShader probe at c88a46b, run 50719909775, failed before its safe marker. The verifier named a nonexistent page file; the actual earlier shell precondition outcome remains unknown. The corrected path and fixed precheck diagnostics at 18b13f1, run 50720410439, observed Chrome 158 with Google SwiftShader, fallback true, and successful four-u32 compute/readback. Cleanup was observed. This is software execution.

The software mode requests --enable-unsafe-swiftshader, --enable-unsafe-webgpu and --use-webgpu-adapter=swiftshader without disabling the browser sandbox or GPU watchdog. Both probes use a fixed first-party four-u32 shader when a device is available, a nonce-bound loopback report and bounded cleanup. The workflows provision no browser, driver or solver. These observations do not qualify physical GPU hardware, performance or solver integration.
