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
        tableIII: Object.freeze({
          sourceTable: 'Table III, rows 16 and 17 in printed order',
          energyZero: 'Fermi energy at Gamma set to zero',
          points: Object.freeze(['Gamma', 'X', 'R', 'Z', 'M', 'A']),
          valenceTopEV: Object.freeze([0, -0.861, -0.924, -1.319, -0.515, -0.419]),
          conductionBottomEV: Object.freeze([3.046, 3.693, 2.950, 3.978, 3.147, 3.545])
        }),
        experimentalCalculationInputCell: Object.freeze({ aAngstrom: 4.59373, cAngstrom: 2.95812, oxygenInternalParameter: 0.3053,
          locator: 'computational details; room-temperature experimental lattice parameters' }),
        optimizedCell: Object.freeze({ aAngstrom: 4.6538, cAngstrom: 2.9697, oxygenInternalParameter: 0.3051,
          locator: 'structural optimization results' }),
        scope: 'open-paper bulk-rutile reference; different method and exact task identity unverified; screening only'
      })
    }),
    graphite: Object.freeze({
      source: 'GW graphite table I', reference: 'https://pure.rug.nl/ws/portalfiles/portal/6714002/2008PhysRevLettGruneis.pdf',
      observable: 'K valence-band separation', arpes: 0.71, arpesUncertainty: 0.015, gw: 0.71, lda: 0.62,
      publishedGraphiteGWTable: Object.freeze({
        source: 'Gruneis et al., Table III, arXiv:0808.1467v2',
        reference: 'https://arxiv.org/pdf/0808.1467',
        phase: 'bulk AB-stacked graphite; four atoms per unit cell',
        bandLabels: Object.freeze(['pi1', 'pi2', 'pi3', 'pi4']),
        points: Object.freeze({
          K: Object.freeze({ gw: Object.freeze([-0.736, -0.025, -0.025, 0.917]), tbGW: Object.freeze([-0.728, -0.024, -0.024, 0.909]) }),
          H: Object.freeze({ gw: Object.freeze([0.020, 0.020, 0.025, 0.025]), tbGW: Object.freeze([0.020, 0.020, 0.025, 0.025]) }),
          M: Object.freeze({ gw: Object.freeze([-3.232, -2.441, 1.655, 2.491]), tbGW: Object.freeze([-3.216, -2.457, 1.656, 2.495]) }),
          Gamma: Object.freeze({ gw: Object.freeze([-9.458, -7.257, 12.176, 12.541]), tbGW: Object.freeze([-9.457, -7.258, 12.184, 12.540]) })
        }),
        tableEnergyZero: 'not specified in the inspected Table III text; preserve printed values and do not substitute Fermi or TU Wien plotting offsets',
        interpretation: 'GW values are the cited ab-initio reference; TB-GW values are a fit to GW, not an independent prediction.',
        noOrbitalWeights: true
      }),
      tuWienRecord: Object.freeze({
        source: 'https://researchdata.tuwien.at/records/v573m-dsx73', doi: '10.48436/v573m-dsx73',
        version: 'v1', published: '2026-07-30', credit: 'Florian Simperl, Maosheng Hao, Alessandra Bellissimo et al.',
        dataLicense: 'CC BY 4.0 per record', scriptsLicense: 'MIT per record; no scripts are used by this inspector',
        pseudopotential: 'POTCAR not included due to VASP licensing restrictions',
        figure4: Object.freeze({
          phase: 'bulk graphite per scoped reference metadata',
          pbeDirectStep: 6, pbeWannierStep: 5, gw0WannierStep: 4,
          directFile: 'data/DFT_figure4/fig4a_vasp_outputs/6_scf_band_structure/vasprun.xml',
          interpolatedPbeFile: 'data/DFT_figure4/band_structure/PBE_band.dat',
          interpolatedGWFile: 'data/DFT_figure4/band_structure/GW_band.dat',
          pbePlotOffsetEV: 6.700, gwPlotOffsetEV: 6.894,
          offsetMeaning: 'Manually chosen to place the Dirac point at K at zero in the plot; neither offset is the OUTCAR Fermi energy.',
          columns: 'path position and energy eigenvalue only; no k-vector or orbital weights in these band files',
          memberStates: Object.freeze(['web reader inaccessible; transfer held; bytes and hash unknown', 'web reader inaccessible; transfer held; bytes and hash unknown', 'web reader inaccessible; transfer held; bytes and hash unknown']),
          verifiedPoints: 0
        }),
        figure5: Object.freeze({
          phase: 'bilayer graphite, distinct from the retained bulk graphite target until exact structure binding',
          method: 'VASP PBE direct long-path band calculation, step 2 after SCF step 1',
          pathLabels: Object.freeze(['Gamma', 'K', 'M', 'Gamma', 'A', 'H', 'L', 'A']),
          settings: Object.freeze({ NBANDS: 80, ENCUT_eV: 700, EDIFF: 1e-7, LORBIT: 11, ICHARG: 11 }),
          bandCalculationFermiEV: 6.698350, scfFermiEV: 6.6881,
          expectedMember: 'data/DFT_figure5/band_structure_data/combined_projected_band_data.csv',
          expectedColumns: 'k-path coordinates, eigenvalues, pz weights and sp2 weights per source description',
          memberState: 'web reader inaccessible; no retry; bytes and SHA-256 unknown',
          rawSHA256: null,
          orbitalBasisContext: 'Figure 4b describes a 16-function carbon sp2 + pz basis; this does not supply state weights.',
          phaseBinding: 'Verify exact cell, ordered sites, layer stacking and periodicity before matching.',
          verifiedPoints: 0
        }),
        scope: 'record metadata only; no archive/member bytes, scripts, or POTCAR accessed; no task match, score, or admission'
      })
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
  const validTarget = typeof targetId === 'string' && Object.hasOwn(publishedBandAnchorEvidence.targets, targetId);
  const anchorId = validTarget ? publishedBandAnchorEvidence.targets[targetId as keyof typeof publishedBandAnchorEvidence.targets] : null;
  const differences = anchorId === 'diamondSi' ? calculatePublishedSiDifferencesMilliEV() : Object.freeze([]);
  let rutilePerKDirectEV = Object.freeze([] as number[]);
  let rutileIndirect: Readonly<{ valencePoint: string; valenceEV: number; conductionPoint: string; conductionEV: number; gapEV: number }> | null = null;
  if (anchorId === 'rutileTiO2') {
    const rows = publishedBandAnchorEvidence.anchors.rutileTiO2.secondaryPublishedReference.tableIII;
    rutilePerKDirectEV = Object.freeze(rows.points.map((_, index) => Number((rows.conductionBottomEV[index] - rows.valenceTopEV[index]).toFixed(3))));
    const valenceMax = Math.max(...rows.valenceTopEV), conductionMin = Math.min(...rows.conductionBottomEV);
    rutileIndirect = Object.freeze({ valencePoint: rows.points[rows.valenceTopEV.indexOf(valenceMax)], valenceEV: valenceMax,
      conductionPoint: rows.points[rows.conductionBottomEV.indexOf(conductionMin)], conductionEV: conductionMin,
      gapEV: Number((conductionMin - valenceMax).toFixed(3)) });
  }
  let graphiteChecks: Readonly<Record<string, unknown>> | null = null;
  if (anchorId === 'graphite') {
    const gw = publishedBandAnchorEvidence.anchors.graphite.publishedGraphiteGWTable.points;
    const kSeparation = Number((gw.K.gw[1] - gw.K.gw[0]).toFixed(3));
    const hSplitting = Number((gw.H.gw[2] - gw.H.gw[1]).toFixed(3));
    graphiteChecks = Object.freeze({ kPi1ToPi2EV: kSeparation, hPi2ToPi3EV: hSplitting,
      kPi2Pi3DegenerateAtPrintedPrecision: gw.K.gw[1] === gw.K.gw[2],
      hPi1Pi2DegenerateAtPrintedPrecision: gw.H.gw[0] === gw.H.gw[1],
      hPi3Pi4DegenerateAtPrintedPrecision: gw.H.gw[2] === gw.H.gw[3] });
  }
  const siliconContext = anchorId === 'diamondSi';
  return Object.freeze({ scope: publishedBandAnchorEvidence.scope, sourceEvidenceSHA256: publishedBandAnchorEvidence.sourceEvidenceSHA256,
    targetId, anchorId, anchor: anchorId ? publishedBandAnchorEvidence.anchors[anchorId] : null,
    siQuotedExperimentDifferences: differences, ntuPrintedProcar: siliconContext ? publishedNTUProcarExcerpt : null,
    rutilePerKDirectEV, rutileIndirect,
    graphiteChecks,
    projectScore: null, scientificValidation: 'not-performed', holdoutAdmission: 'none' });
}
