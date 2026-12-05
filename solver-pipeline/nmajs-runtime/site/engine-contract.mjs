export function bindNmaModules(geometry, nma) {
  if (typeof geometry?.buildKirchhoff !== 'function') throw new TypeError('Pinned geometry module does not export buildKirchhoff');
  if (typeof nma?.diagonalize !== 'function') throw new TypeError('Pinned nma module does not export diagonalize');
  return Object.freeze({ buildKirchhoff: geometry.buildKirchhoff, diagonalize: nma.diagonalize });
}
