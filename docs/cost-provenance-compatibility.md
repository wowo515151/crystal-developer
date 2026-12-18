# Cost provenance compatibility

The owned provenance checks cover the bounded v1 Provenance and SourceRef JSON contracts. They establish structural validity only. Source review, rights, applicability and scientific measurements require separate evidence.

The national EIA reference remains version 1. The Massachusetts reference is version 2 because its earlier version placed a 204-character hash description in the 128-character SourceRef version field. Version 2 retains the source facts, observation date and snapshot digest, and records the hash description in provenance limitations. Its record binding changes.

Previously saved Massachusetts version 1 records remain unchanged. The current reader rejects them as invalid history and refuses further EIA-reference appends in that project. No automatic migration, resealing or relinking is performed. A clean project can save the corrected version 2 reference.

Conditional energy amounts use explicitly declared user assumptions. They do not establish site tariffs, measured process energy, accepted output, manufacturing cost or financial rankability.
