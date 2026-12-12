(() => {
  function validateSelectedPositiveModeIndex(value, modeCount) {
    if (value === undefined) return undefined;
    if (!Number.isSafeInteger(value) || value < 1 || value > modeCount) {
      throw new RangeError('Selected positive mode index must be an integer from 1 through modeCount.');
    }
    return value;
  }

  function absoluteModeComponents(eigenvectors, nodeCount, modeCount, selectedPositiveModeIndex) {
    validateSelectedPositiveModeIndex(selectedPositiveModeIndex, modeCount);
    if (!Number.isSafeInteger(nodeCount) || nodeCount < 2 || nodeCount > 64
      || !Number.isSafeInteger(modeCount) || modeCount < 1 || modeCount >= nodeCount
      || eigenvectors == null || eigenvectors.length !== nodeCount * modeCount) {
      throw new TypeError('GNM eigenvector dimensions do not match the requested modes and sites.');
    }
    const offset = (selectedPositiveModeIndex - 1) * nodeCount;
    const profile = new Array(nodeCount);
    for (let node = 0; node < nodeCount; node++) {
      const component = eigenvectors[offset + node];
      if (typeof component !== 'number' || !Number.isFinite(component)) {
        throw new TypeError('GNM eigenvector components must be finite numbers.');
      }
      profile[node] = Math.abs(component);
    }
    return profile;
  }

  function createModeView(input, eigenvalues, eigenvectors, fluctuations) {
    if (!input || !Array.isArray(input.coordinatesAngstrom) || eigenvalues == null
      || !Number.isSafeInteger(eigenvalues.length) || !Array.isArray(fluctuations)
      || fluctuations.length !== input.coordinatesAngstrom.length) {
      throw new TypeError('GNM mode-view output arrays do not match the supplied sites.');
    }
    const selected = validateSelectedPositiveModeIndex(input.selectedPositiveModeIndex, input.modeCount);
    if (selected === undefined) {
      return {
        nodeValues: fluctuations,
        nodeValueMeaning: 'relative, uncalibrated mean-square fluctuation; marker size and color show the score',
        metrics: [],
        summary: '',
      };
    }
    if (eigenvectors == null || eigenvalues.length !== input.modeCount) {
      throw new TypeError('GNM selected-mode eigenpair arrays do not match modeCount.');
    }
    const profile = absoluteModeComponents(eigenvectors, input.coordinatesAngstrom.length, input.modeCount, selected);
    return {
      nodeValues: profile,
      nodeValueMeaning: `absolute component of returned positive mode ${selected}; dimensionless normalized eigenvector component`,
      metrics: profile.map((value, index) => ({
        label: `GNM returned positive mode ${selected} absolute component node ${index + 1}`,
        value,
        units: 'dimensionless normalized eigenvector component',
      })),
      summary: ` Displayed node colors and sizes show absolute components of returned positive mode ${selected}. Signs and bases in repeated or near spectra can vary; these values are not displacement vectors, physical amplitudes, or atom motions.`,
    };
  }

  Object.defineProperty(globalThis, 'CrystalDeveloperNmaJsModeViewCore', {
    value: Object.freeze({ validateSelectedPositiveModeIndex, absoluteModeComponents, createModeView }),
    writable: false,
    configurable: false,
  });
})();
