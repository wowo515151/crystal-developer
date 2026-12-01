# Exact Starrydata context projection

This is a bounded primary-paper review aid. It does not admit scientific records,
normalize specimens, certify total thermal conductivity, compute PF/ZT, train a
model or activate an R2 capability. Every displayed source string is an untrusted
evidence hint, never an instruction or an eligibility decision.

`context-selection.json` freezes the three composite sample keys and nine raw
curve digests from successful selection run46643250494, source commit
`b657a5d76931ac341424faf1ccd106dbd174b29f`. Its exact report SHA256 is
`21a3840a24687546c6bbca1c617e22c11b3ec75f40f51166f67cf86f56eeecbe`.
The reference report contains no source arrays. The policy retains the approved
release462761993/data-20261129 and all three compressed-asset hashes unchanged.

The manual, read-only `starry-context.yml` workflow uses the existing pinned
checkout/upload actions and the reviewed preinstalled Python interpreter. The
controller calls the same inspector publisher-metadata, exact TLS redirect,
compressed SHA256/size, bounded gzip and strict CSV guards. It consumes all
9592 paper,55998 sample and159596 curve rows, then requires exactly three selected
papers,three composite samples and nine unique selected curves. It checks DOI,
source composition label, figure ID, property and units and rebuilds the original
curve SHA256 from the exact raw selected fields. A contradiction, missing identity
or duplicate selected variant fails rather than selecting a convenient replacement.
Other samples may legitimately share the same figure ID; figure IDs are not
mistaken for unique curve or physical specimen identities.

The reviewed [NIMS CSV documentation](https://starrydata.nims.go.jp/hp/en/manual/download/)
identifies separate `sample_name`, `figure_name`, title and structured
`sample_info` columns. The projector reports each selected curve's actual
`figure_name` and whether that key exists independently of internal `figure_id`.
Missing names stay absent. This CSV profile has no separate curve-legend field;
`sample_name` is preserved as its own hint, never silently renamed a verified
legend. All joins use `(SID,sample_id)` plus the selected property/figure binding.

Only the policy's twelve named scientific descriptors and their
`category`, `comment`, `extracted` fields are considered. A complete short
single-fact label can be retained, including a direction such as perpendicular
to pressing. Each emitted hint includes its original descriptor/field and a
canonical-JSON value SHA256. All strings are at most160 characters, with title
at most240; descriptor values have at most24 words and titles40. Values with
multiple sentences, multiline/control characters, contact/URI, code or instruction
shapes are withheld. URI detection covers generic scheme prefixes followed by
non-whitespace, including file/FTP/custom schemes. Short control-flow statements,
member/index assignments, declaration assignments and shell-command forms are
also withheld. Scientific labels with a colon followed by a space, ordinary
quantity equalities, coordinate labels and crystallographic directions remain
supported; the filter does not reject every colon or equals sign. These conservative filters can withhold legitimate source
facts; withholding is not evidence of invalid science. A longer or withheld string
returns only reason, full original character length and hash, never a misleading
truncated fact. Nontext values are withheld without exporting arrays/objects;
their canonical hash tags exact Decimal values rather than rounding them.
Captions, curve comments, author/contact fields, `composition_details`, article
paragraphs and all source axes/ordinates are excluded.

The only retained artifact is `starry-context-evidence/report.json`, capped at
32768 UTF8 bytes with source/run identity, receipt/source hashes, retrieval time,
counts and private-temporary-directory cleanup status. An oversized projection
is omitted and reported failed; it is not silently truncated. Error reports have
fixed stage/code metadata only, without exception bodies. Source CSV/gzip files
are deleted by the temporary-directory context, including on projection failure.
No output is an executable schema or trusted instruction.

## Primary review and unresolved context

The following are manual research findings, not inferred from the projection.
They remain separate from any future measured-record qualification.

| Frozen selection | Primary evidence and required binding |
| --- | --- |
| SID11523/sample8270; DOI10.1039/c5tc01731a; Bi1.98Au0.02Te2.7Se0.3 | Lee et al., *Enhanced thermoelectric performance of n-type Cu0.008Bi2Te2.7Se0.3 by band engineering*, J. Mater. Chem. C3,10604–10609(2015). The [publisher abstract](https://pubs.rsc.org/en/content/articlelanding/2015/tc/c5tc01731a/unauth) and [author institution](https://pure.uos.ac.kr/en/publications/enhanced-thermoelectric-performance-of-n-type-cusub0008subbisub2s/) cover Au substitution in Cu-free and Cu-intercalated polycrystalline bulks. The title is not proof of a DOI mismatch. Exact x=0.02/Cu-free legend and selected panels remain necessary. Methods, common direction, total-κ/electrical boundary and uncertainties were not accessible. |
| SID119/sample1405; DOI10.1002/aenm.201401391; Bi0.5Sb1.5Te3 | Zheng et al., *Mechanically Robust BiSbTe Alloys with Superior Thermoelectric Performance: A Case Study of Stable Hierarchical Nanostructured Thermoelectric Materials*, Advanced Energy Materials5,1401391(2015). The [publisher](https://advanced.onlinelibrary.wiley.com/doi/10.1002/aenm.201401391) and [Caltech author record](https://authors.library.caltech.edu/records/qsng4-et656) describe p-type commercial zone-melted material and melt-spun/plasma-activated-sintered variants. The [institutional supplement](https://deepblue.lib.umich.edu/bitstream/handle/2027.42/110857/aenm201401391-sup-0001-S1.pdf) distinguishes ZM/MS10/MS20/MS30/MS40 and annealed/unannealed MS10. Formula alone cannot select the specimen. Main methods/common direction/total-κ/open-circuit convention and numerical uncertainty remain unverified. |
| SID1249/sample1530; DOI10.1016/j.intermet.2011.03.006; source label Bi2Te3 | Wang et al., *Enhanced performances of melt spun Bi2(Te,Se)3 for n-type thermoelectric legs*, Intermetallics19,1024–1031(2011). The [publisher record](https://www.sciencedirect.com/science/article/abs/pii/S0966979511000689) and [article linked by its author's public profile](https://www.academia.edu/9626611/Enhanced_performances_of_melt_spun_Bi_2_Te_Se_3_for_n_type_thermoelectric_legs) describe MS-SPS bulk material. S/σ were measured simultaneously with ZEM-1 in low-pressure He at300–500K; κ derives from LFA457 diffusivity, DSC Q20 heat capacity and Archimedes density. Paper Fig3(a)/(b) is S/σ, Fig6(a) κ versus6(b) calculated lattice κ. Confirm those exact panels and MS-SPS-0 legend. Critically, Table1 x=0 is nominal Bi2Te3.06/EDS Bi2Te3.05, so the Starry label must not assert measured stoichiometry. Current-paper common direction and explicit open-circuit boundary/uncertainty remain unknown. |

Candidate3 currently offers the most accessible methods evidence; candidate2 has
more exact common temperatures. Neither advantage establishes a compatible
same-specimen reference. A statement about randomly oriented grains or isotropy
does not automatically provide a measured tensor convention or a current-paper
direction. Generic κ is never promoted to total/open-circuit κ by its name or
by reference to standard equipment alone. Exact panel and source context must
be manually established. Instrument uncertainty and digitization uncertainty
are separate; missing values for either remain unknown, never zero.

`DataType=Experiment` remains a source hint, not native measured-evidence
authority. The projector reports nominal-versus-actual composition unresolved
for every candidate. It does not turn source labels into phase identities,
correct the Bi2Te3 formula, assume carrier concentration/doping or manufacture
any absent processing, direction, method or uncertainty fields.

[NIMS licenses measurement data and metadata under CC BY4.0](https://starrydata.nims.go.jp/hp/license/),
requiring Starrydata and applicable original-paper attribution and indication
of changes. That does not license original article text or full third-party
figures. Publisher copyright notices on RSC/Wiley/Elsevier material remain
separate. This workflow returns bounded factual metadata only; no figure images
or article text are redistributed.

## Verification status

`python -I -B -m unittest discover -s tests/starry -p test_context.py` contains19
first-party synthetic tests: exact pins, complete short hints, absent fields,
independent figure names, no private/caption/array export, text/control/code/contact/URI,
control-flow/assignment/shell withholding with scientific colon/equality positives,
withholding, unresolved DataType/composition, contradictory bindings and raw hashes,
duplicates/missing records, deterministic ordering, existing numeric/JSON guards,
and an oversized-report failure that preserves cleanup metadata without truncated context.
Local execution uses only those hand-authored synthetic records and standard
Python; the networked controller is not run locally. Actual pinned-source
context projection and cleanup evidence remain pending the parent's hosted run.

Hosted run **46649088490** passed the exact three-sample/nine-curve projection and removed temporary source. The [verified receipt](verification/starry-context-20261201.json) binds twelve source files and retains complete short hints. Actual sample names are **BA0.02TS**, **ZM** and **x-0.0**, respectively. All scientific-admission flags remain false.

The actual sample1530 CSV hints say Seebeck **3b**, conductivity **3a** and thermal **6**. The [author-linked paper's extracted caption](https://www.academia.edu/9626611/Enhanced_performances_of_melt_spun_Bi_2_Te_Se_3_for_n_type_thermoelectric_legs) instead assigns Seebeck3(a), conductivity3(b), total thermal6(a) and lattice6(b). This is a retained metadata conflict, not proof that numerical ordinates are swapped. No automatic correction or admission occurs.

Sample1405 is explicitly **ZM**, with conductivity4a, Seebeck4b and thermal4c. Those panel roles agree with the [indexed institutional primary caption](https://deepblue.lib.umich.edu/bitstream/2027.42/110857/1/aenm201401391.pdf#page=5), which separates total thermal conductivity in4c from the lattice-plus-ambipolar inset. The direct PDF request returned403; no access workaround was used. Full methods/direction qualification remains pending.
