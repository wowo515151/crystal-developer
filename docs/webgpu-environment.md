# Hosted Chrome WebGPU environment probes

The default Chrome 158 headless probe at 5dcf63a, run 50717569839, observed a secure context and the WebGPU API but no adapter. No device, shader or compute result was obtained. Browser process exit, server closure and temporary directory removal were observed.

The separate explicitly requested bundled SwiftShader probe at c88a46b, run 50719909775, failed in the probe step after source retrieval. The safe result marker was absent. The step checks the fixed Chrome version and bundled SwiftShader library and ICD before launch; the retained evidence does not identify which check failed. No software adapter or compute result is established. No second dispatch was made.

The software mode requests --enable-unsafe-swiftshader, --enable-unsafe-webgpu and --use-webgpu-adapter=swiftshader without disabling the browser sandbox or GPU watchdog. Both probes use a fixed first-party four-u32 shader when a device is available, a nonce-bound loopback report and bounded cleanup. The workflows provision no browser, driver or solver. These observations do not qualify physical GPU hardware, performance or solver integration.
