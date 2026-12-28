/** Published reference facts for screening only; never project scores or validation. */
export const publishedBandAnchorEvidence = Object.freeze({
  sourceEvidenceSHA256: 'f75f6631b61e3ba3fc0ed05fbe127ebc3a3551ec7314a90a3009745b3c96e708',
  scope: 'published bulk reference observations for screening only; no provider task match, project prediction, holdout admission, or redistribution clearance',
  units: 'eV',
  targets: Object.freeze({
    'JVASP-1002': 'diamondSi',
    'mp-149': 'diamondSi',
    'JVASP-5': 'rutileTiO2',
    'JVASP-48': 'graphite'
  }),
  anchors: Object.freeze({
    diamondSi: Object.freeze({
      source: 'Soininen et al. table 2; Kang et al. table III',
      references: Object.freeze(['https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=841698', 'https://arxiv.org/pdf/1008.4320']),
      zero: 'valence maximum in each calculation',
      states: Object.freeze(['Gamma1v', 'Gamma15c', 'X1c', 'L1c', 'L3c']),
      calculations: Object.freeze({
        soininenLDA: Object.freeze([-12.01, 2.56, 0.66, 1.42, 3.36]),
        soininenGWJ40: Object.freeze([-11.6, 3.21, 1.32, 2.05, 4.05]),
        kangLDA: Object.freeze([-11.97, 2.56, 0.64, 1.42, 3.33]),
        kangGWGPP: Object.freeze([-11.74, 3.35, 1.46, 2.18, 4.21])
      }),
      quotedExperiment: Object.freeze({ Gamma15c: 3.4, X1c: 1.3, L3c: 4.15 }),
      ambiguities: Object.freeze([
        'L1c has two experimental alternatives and is excluded from comparison.',
        'X1c is distinct from the indirect minimum.'
      ]),
      orbitalScalar: Object.freeze({
        source: 'Qiao et al., Fig. 3 and accompanying text, p. 6',
        reference: 'https://arxiv.org/pdf/2303.07877',
        archiveRecord: 'https://archive.materialscloud.org/records/jwgcf-wv697',
        archiveMember: 'PDWF_export_20230314.aiida',
        archiveSize: '15.2 GiB',
        archiveStatus: 'unopened',
        comparison: Object.freeze({ baselinePseudopotential: 0.83, regeneratedIncluding3d: 0.99 }),
        meaning: 'Total CBM PAO projectability for 3s/3p versus a regenerated pseudopotential adding 3d. The difference is not a d fraction or individual-site weight.'
      })
    }),
    rutileTiO2: Object.freeze({
      source: 'GW band structure table II', reference: 'https://arxiv.org/pdf/1006.4085',
      zero: 'method-specific valence maximum', points: Object.freeze(['Gamma', 'M', 'R']),
      ldaValence: Object.freeze([0, -1.06, -1.04]), ldaConduction: Object.freeze([1.75, 1.8, 1.78]),
      gwValence: Object.freeze([0, -1.15, -1.12]), gwConduction: Object.freeze([3.38, 3.4, 3.34]),
      gwDirectPrinted: Object.freeze([3.38, 4.55, 4.45]), gwGammaToR: 3.34,
      ambiguity: 'The printed direct R gap 4.45 eV is separate from the Gamma-to-R indirect gap 3.34 eV; rounded R levels yield 4.46 eV.',
      secondaryPublishedReference: Object.freeze({
        source: 'C. E. Ekuma and D. Bagayoko, Ab-initio Electronic and Structural Properties of Rutile Titanium Dioxide',
        reference: 'https://arxiv.org/abs/1011.1315',
        method: 'non-relativistic ground-state LDA, LCAO, BZW method',
        indirectGapEV: 2.95,
        indirectTransition: 'Gamma to R',
        directGapGammaEV: 3.05,
        latticeAAngstrom: 4.65,
        latticeCAngstrom: 2.97,
        oxygenInternalParameter: 0.3051,
        bulkModulusGPa: 215,
        qualitativeCharacter: 'O 2p–Ti 3d hybridization in valence bands',
        scope: 'open-paper bulk-rutile reference; different method and exact task identity unverified; screening only'
      })
    }),
    graphite: Object.freeze({
      source: 'GW graphite table I', reference: 'https://pure.rug.nl/ws/portalfiles/portal/6714002/2008PhysRevLettGruneis.pdf',
      observable: 'K valence-band separation', arpes: 0.71, arpesUncertainty: 0.015, gw: 0.71, lda: 0.62
    })
  })
});

export const publishedNTUProcarExcerpt = Object.freeze({
  source: 'https://www.cc.ntu.edu.tw/chinese/epaper/0047/20181220_4709.html',
  localObservationSHA256: '5791fa77ca91ee54e97adf7f5bfd8373bc89cc992bbbbbf0ecdf8aff890ae00',
  locator: 'PROCAR figure indexed image description; EIGENVAL figure for rounded comparison; original parent files unavailable',
  mode: 'VASP LORBIT 10 per article',
  context: 'Silicon primitive-cell discussion; geometry and calculation identity unresolved',
  header: 'Li32Si32',
  spin: null,
  energyZero: null,
  kCount: 8,
  bandCount: 16,
  ionCount: 2,
  narrativePointCount: 40,
  narrativeWeight: 0.025,
  kPointOneBased: 1,
  reciprocal: Object.freeze([0.5, 0.5, 0.5]),
  kWeight: 0.125,
  bandOneBased: 1,
  energyEV: -3.53234595,
  eigenvalRoundedEV: -3.532346,
  occupation: 2,
  axes: Object.freeze(['s', 'p', 'd', 'total']),
  rows: Object.freeze([
    Object.freeze({ row: 'ion 1', thousandthsOfRawWeight: Object.freeze([221, 13, 0, 234]) }),
    Object.freeze({ row: 'ion 2', thousandthsOfRawWeight: Object.freeze([221, 13, 0, 234]) }),
    Object.freeze({ row: 'printed sum', thousandthsOfRawWeight: Object.freeze([442, 26, 0, 468]) })
  ]),
  validation: 'Displayed row sums and column totals agree at printed precision; EIGENVAL agrees to six decimals.',
  unsupported: Object.freeze([
    'No original PROCAR or EIGENVAL file is available; this is a secondary page figure description.',
    'The page context describes silicon while the EIGENVAL header says Li32Si32; no target structure or calculation identity is established.',
    'The prose describes 40 points with weight 0.025 while both excerpts show 8 points with weight 0.125.',
    'Spin and energy zero are not stated for this excerpt.',
    'Only aggregate s, p, and d channels are shown; no m-resolved or per-species/per-site identity is established.',
    'The unprinted residual is preserved and not assigned to a channel.'
  ]),
  admission: 'none',
  score: null
});

/** Differences are screening calculations over cited published values, never project scores. */
export function calculatePublishedSiDifferencesMilliEV() {
  const anchor = publishedBandAnchorEvidence.anchors.diamondSi;
  const methods = [
    ['soininen.gwJ40', anchor.calculations.soininenGWJ40],
    ['kang.gwGPP', anchor.calculations.kangGWGPP]
  ] as const;
  return Object.freeze(methods.map(([method, values]) => Object.freeze({ method,
    comparisons: Object.freeze(Object.entries(anchor.quotedExperiment).map(([state, experiment]) => {
      const index = anchor.states.indexOf(state);
      return Object.freeze({ state, calculatedMinusQuotedExperimentMilliEV: Math.round((values[index] - experiment) * 1000) });
    }))
  })));
}

/** Exact target mapping comes from retained source identity; unknowns remain absent. */
export function inspectPublishedBandScreening(targetId: string | null) {
  const anchorId = targetId === null ? null : publishedBandAnchorEvidence.targets[targetId as keyof typeof publishedBandAnchorEvidence.targets] ?? null;
  const differences = anchorId === 'diamondSi' ? calculatePublishedSiDifferencesMilliEV() : Object.freeze([]);
  const siliconContext = anchorId === 'diamondSi';
  return Object.freeze({ scope: publishedBandAnchorEvidence.scope, sourceEvidenceSHA256: publishedBandAnchorEvidence.sourceEvidenceSHA256,
    targetId, anchorId, anchor: anchorId ? publishedBandAnchorEvidence.anchors[anchorId] : null,
    siQuotedExperimentDifferences: differences, ntuPrintedProcar: siliconContext ? publishedNTUProcarExcerpt : null,
    projectScore: null, scientificValidation: 'not-performed', holdoutAdmission: 'none' });
}
