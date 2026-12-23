// Shared by the solver registry and the retained PubChem selection surface.
export const pubchemMmff94Profile = Object.freeze({
  id: 'openchemlib-mmff94',
  name: 'OpenChemLib MMFF94-family table minimizer',
  inputProfile: 'pubchem-selected-isomeric-smiles-mmff94-single@1',
});
export const pubchemSolverProfiles = Object.freeze([pubchemMmff94Profile]);
