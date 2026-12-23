# MgO magnesite calcination analog

The source summary in `packages/candidates/reference/mgo-magnesite-calcination-analog.json` adapts Yuniati et al. (2019), DOI 10.14203/risetgeotam2019.v29.1016. The publisher licenses the article under CC BY-SA 4.0. The summary is separately attributed and distributed under CC BY-SA 4.0. First-party program code remains under the project MIT license. The summary contains no copied figures or narrative.

Import `assessNativeMgoMagnesiteCalcination` from `packages/sdk/src/mgo-magnesite-calcination-native.mjs`. Supply `feedPhase`, `feedForm`, `productPhase`, `temperatureC`, `dwellSeconds` and `atmosphere`. Use `null` for an unconstrained atmosphere. The nominal context is magnesite, mixed-ore-powder, periclase, 400 °C and 1800 seconds. A specified atmosphere remains unresolved. The fixed agent method `materials.mgoMagnesiteCalcination.context` accepts one argument with the same fields through `dispatchMgoMagnesiteCalcinationAgent` in the adjacent agent module.

The paper reports MgO diffraction peaks after calcining natural mixed ore. The nominal CO2 coproduct is inferred from carbonate decomposition. Gas measurement, quantitative phase purity, accepted yield and atmosphere are unreported. This context does not admit a candidate parent, register a terminal template, establish a mechanism, or qualify a physical route. The existing candidate authority requires an independently admitted parent and template.

SDK and agent results include the source citation, DOI, URL, license link and adaptation notice. Retain these fields when sharing the adapted source summary. The summary remains CC BY-SA 4.0 and the first-party code remains MIT licensed.
