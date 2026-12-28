# Retained PubChem query coverage

Run `node scripts/report-molecular-query-coverage.mjs` from the source root with the original local name and structure receipts. The command prints JSON. It checks the inventory digest against the discovery run, then links the followup by receipt digest, run, source commit, position, challenge tag and exact CID. Both directions must agree for every record and method in the SDK and serialized headless agent. No network access is needed.

Read the predeclared search groups separately from the six older CID controls. Positions are one-based within each group. A tag describes the intended search. A CID match shows that the two returned summaries agree on the identifier. Neither establishes that the candidate satisfies the intended scientific class.

The discovery group has 16 searches, 15 distinct candidates and eight retained followups. Seven have reported 3D data and one has 2D data. No candidate was returned for the mixture query. Seven more candidates lack retained followup. Eight first fail the item-specific rights check, including the 2D case. Unsearched holdout requests keep all 16 positions and do not count as provider misses. No raw structure was parsed by this review. No calculation completed or received independent validation.

Use `byMethod` within each group or challenge class for first failures among followed-up records. The two methods inspect the same eight records. Each pair is counted once across both directions and interfaces. An empty method failure table with zero inspected records means there was no comparison.

Keep both receipts in their original byte representation. Missing or modified evidence rejects the report. The report omits search strings, individual identifiers and provider payloads. Class counts and positions may still reveal selection intent.
