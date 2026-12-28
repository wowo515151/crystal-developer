# CAFES-QM9 stored orbital WebGPU projection

This source topic adds an explicit GPU.js/WebGPU projection path for one retained
CAFES-QM9 source RHF spatial molecular orbital. It reuses the existing
stored-QH9 payload checks, Gaussian basis preparation, grid construction, and
source-order MO coefficients. GPU.js computes the per-voxel AO/coefficient dot
product in slabs of at most 2,048 rows. The existing CPU evaluator remains the
normal field path.

The caller selects only a retained sample ID, source MO index, and bounded
sample indices. It cannot provide a kernel, worker, runtime URL, or data payload.
The browser catalogue service resolves the existing pinned CAFES catalogue and
checks the compressed and decoded payload, shard, source frame, and license
before the projector receives AO rows. The operation is exposed through the
typed chain and `cafes.qh9.rhf-mo.project` SDK agent method.

The GPU worker uses the already pinned same-origin GPU.js bundle path. It records
WebGPU dispatch, queue submission, mapped readback, cleanup acknowledgement,
adapter information, device limits, and a digest of the available adapter
identity fields. SwiftShader, llvmpipe, lavapipe, WARP, and recognized software
adapters are labeled `software`. Recognized physical-vendor strings are only
`physical-candidate-unverified`; missing or ambiguous identity is
`unclassified`. Every result sets `hardwareGainEligible` to false. No speed or
hardware qualification is asserted.

The host compares every returned f32 slab with a bounded CPU dot-product
reference from the same validated AO rows and source MO coefficients. This is
implementation parity only; scientific accuracy remains `not-qualified`. A
missing Worker or WebGPU adapter before submission produces a clearly labeled
CPU fallback. A device loss, identity failure, limit failure, result mismatch,
or uncertain cleanup rejects the GPU request instead of silently switching
backends. Cancellation retains the worker lease until its cleanup acknowledgement
or the existing bounded quarantine path.

Per-batch wall time starts before worker creation and ends after result
validation and worker cleanup. It therefore includes worker startup, GPU.js
import and compilation, structured input transfer, dispatch, mapped readback,
and cleanup. The field receipt also reports full grid-generation wall time and
the sum of batch wall times. These timings are descriptive; CPU remains the
default, and no throughput conclusion follows from a single run.

Offline controls validate selection and source-binding rejection, f32 parity
limits, worker closure and explicit agent routing without executing the GPU
worker. No browser, solver, GPU kernel, hosted workflow, or provider was run in
this source topic. A hosted Chrome result and real-device evidence remain open.
