# Native project CAS contention

The [hosted stock-Chrome cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50564607549) placed a test-only entry barrier around two independent native IndexedDB compare-and-swap calls. Both captured the same revision-1 preimage. The unchanged native methods returned true and false respectively. The losing project session reported a revision conflict. An explicit retry preserved both synthetic A/F records at revision 3, verified after close, reopen and export.

The earlier [API-level cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50564173106) established competing saves and conflict recovery without locating the conflict phase. The new cohort also checks portability of prepared candidates before contention. Neither establishes post-conflict UI export, quota behavior, universal durability or all transaction races. Imported evidence remains untrusted and grants no replay or scientific authority.
