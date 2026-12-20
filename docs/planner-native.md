# Native finite planner qualification

The original planner cases exercise the phase-aware producer, consumer and
purchase indexes, all supported alternatives, missing catalogue coverage,
duplicate stock and forged index rejection. They also exercise bounded route
behavior. The native-only runner uses the existing owned validators and
native rational backend.

[Run 50688964660](https://github.com/wowo515151/crystal-developer/actions/runs/50688964660)
passed all 23 ordered cases at 01b8e74620749c44d76f81e86cd30a40776ec655.
The native fixture seam asserts the original 2:1 coefficients and supplies
their fixed 4:2 doubles. The legacy fixture path and original outcome
assertions remain intact.

Earlier runs 50688436582 and 50688602207 failed. The first stopped before
Node at the sparse-checkout guard for the pinned MJS case file. The second
reached the direct Fraction constructor in fixture setup. The corrected
cohort avoids importing that dependency.

This is finite synthetic functional evidence. Strict typing, production
generated validators, public SDK activation, physical feasibility and global
optimality remain outside the qualification.
