# Accepted wafers in a single dated batch

Pass `profile: 'accepted-wafer'` to `deriveApplicationProductCostContext` with an engine-issued evaluation, one target and a supported `count` in pieces. Use the exact target context and `accepted-target:<targetId>` basis. The count evidence must cite the inspection reference. The host still validates provenance and the original economics engine checks issuance.

The additional `wafer` declaration names the exact output lot and grade, price date, evaluation ID, complete unordered route operation IDs and inspection reference. Give inspected, accepted, rejected and open rework pieces as canonical nonnegative decimal integer strings, up to 40 digits. The inspected population must equal accepted plus rejected with zero open rework. A rejection in the native ledger must agree with the presence of rejected pieces. Mass fractions cannot determine piece counts.

This narrow template prices one closed batch. Its only terminal output must be an inspected wafer inventory lot. The lot is fully withdrawn by one target with no subsequent feed. The scenario must be complete and financially rankable. Rejects remain terminal and have no assumed salvage value. The adapter checks declared counts against the accepted measurement and native ledger, without certifying the accuracy of caller declarations or calculating yield from raw material mass.

A missing lot, unresolved rework, incomplete cost, zero accepted population, or mismatched reference leaves no wafer price. Malformed native records or invalid measurement evidence may be rejected by the existing contracts. A known result is the scenario batch cost per accepted piece in its stated currency. It gives no device output, module price, cost per watt or process qualification.

The pure tests in `tests/applications/wafer-lot.test.mjs` check this preflight in isolation. The existing economics integration still requires the hosted decimal, rational and provenance dependencies.

## Hosted economics case awaiting execution

The existing hosted `runProductFormCostContextChecks` entry in `tests/applications/product-form-cost-context.test.ts` keeps its five named checks. Within the ceramic piece check it also sends a growth lot to a terminal quality assessment, selects its inspected inventory and asks the original economics engine to evaluate the two operations. The fixture reuses the synthetic water ledger for software testing only.

One supported piece should cost exactly the batch amount in CAD, with its issued evaluation ID. The declared inspection, target, price date and quantity are separate inputs. Changing the output lot to the upstream lot, shortening the route, declaring all pieces rejected, leaving rework open, or omitting count evidence should withhold the basis. Copying the issued evaluation or supplying a wafer declaration for a ceramic must be rejected. The ceramic result is checked again after the wafer requests.

These are authored expectations. A hosted run at the changed source revision still has to demonstrate them. Older five-check reports do not cover this addition. Match the test-source digest and the imported lot guard before admitting new evidence.
