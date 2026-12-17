// Attributed source-class reference. The separate thermal observation is not a matched input.
const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

export const zhouSnSeSourceSnapshotSha256 = '4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3';
export const zhouSnSeSourceSnapshotJson = "{\"schemaVersion\":1,\"source\":{\"doi\":\"10.1038/s41563-021-01064-6\",\"citation\":\"Zhou C, Lee YK, Yu Y et al. Polycrystalline SnSe with a thermoelectric figure of merit greater than the single crystal. Nature Materials 20, 1378–1384 (2021).\",\"articleURL\":\"https://pmc.ncbi.nlm.nih.gov/articles/PMC8463294/\",\"version\":\"PMC8463294.1\",\"license\":\"CC BY 4.0\",\"licenseURL\":\"https://creativecommons.org/licenses/by/4.0/\",\"distributor\":\"NLM PMC Open Access cloud\",\"attribution\":\"Source: Zhou et al., Nature Materials (2021), CC BY 4.0. Selected cached numeric cells and normalized source-class metadata; no author or NLM endorsement.\",\"status\":\"PMC published version; is_retracted=false at review; no correction notice found in targeted search, not proof none exists.\",\"workbooks\":[{\"url\":\"https://pmc-oa-opendata.s3.amazonaws.com/PMC8463294.1/41563_2021_1064_MOESM5_ESM.xlsx?md5=af4d46375d68780ccc80e159d631e93a\",\"metadataURL\":\"s3://pmc-oa-opendata/PMC8463294.1/41563_2021_1064_MOESM5_ESM.xlsx?md5=af4d46375d68780ccc80e159d631e93a\",\"bytes\":46854,\"md5\":\"af4d46375d68780ccc80e159d631e93a\",\"sha256\":\"2041f66c4e5ef92e1ed71d98b0dfab3df9f239cb2f2994bf68708018c6434fb5\"},{\"url\":\"https://pmc-oa-opendata.s3.amazonaws.com/PMC8463294.1/41563_2021_1064_MOESM6_ESM.xlsx?md5=95a650c0878caa2b1cdd3bae7b54b7dc\",\"metadataURL\":\"s3://pmc-oa-opendata/PMC8463294.1/41563_2021_1064_MOESM6_ESM.xlsx?md5=95a650c0878caa2b1cdd3bae7b54b7dc\",\"bytes\":20945,\"md5\":\"95a650c0878caa2b1cdd3bae7b54b7dc\",\"sha256\":\"4a19bde191147f20694dd0912bd429854768528e8ee819a7d37fc234ef1c1e4f\"}]},\"electrical\":{\"class\":\"Purified nominal Na0.03Sn0.965Se polycrystalline, parallel to SPS direction\",\"carrier\":\"Hole-doped p-type series; specific concentration unknown\",\"association\":\"Figures 5a and 5b x=0.03 purified; electrical conductivity and Seebeck measured simultaneously. Source-local class, not a unique physical coupon.\",\"seebeck\":{\"sheet\":\"Figure 5b\",\"label\":\"Seebeck coefficient (x=0.03, purified)\",\"unit\":\"uV/K\",\"unitBasis\":\"Article text reports microvolts per kelvin; sheet label omits unit.\",\"cells\":[{\"temperatureCell\":\"E2\",\"valueCell\":\"F2\",\"temperatureText\":\"311.74822999999998\",\"valueText\":\"190.82817\"},{\"temperatureCell\":\"E3\",\"valueCell\":\"F3\",\"temperatureText\":\"324.36873000000003\",\"valueText\":\"200.56961000000001\"},{\"temperatureCell\":\"E4\",\"valueCell\":\"F4\",\"temperatureText\":\"348.83184999999997\",\"valueText\":\"210.41024999999999\"},{\"temperatureCell\":\"E5\",\"valueCell\":\"F5\",\"temperatureText\":\"373.28026999999997\",\"valueText\":\"220.56141\"},{\"temperatureCell\":\"E6\",\"valueCell\":\"F6\",\"temperatureText\":\"397.98968000000002\",\"valueText\":\"230.02930000000001\"},{\"temperatureCell\":\"E7\",\"valueCell\":\"F7\",\"temperatureText\":\"422.92556000000002\",\"valueText\":\"242.83593999999999\"},{\"temperatureCell\":\"E8\",\"valueCell\":\"F8\",\"temperatureText\":\"448.03021000000001\",\"valueText\":\"256.35681\"},{\"temperatureCell\":\"E9\",\"valueCell\":\"F9\",\"temperatureText\":\"473.29140000000001\",\"valueText\":\"267.48410000000001\"},{\"temperatureCell\":\"E10\",\"valueCell\":\"F10\",\"temperatureText\":\"498.50117999999998\",\"valueText\":\"279.66825999999998\"},{\"temperatureCell\":\"E11\",\"valueCell\":\"F11\",\"temperatureText\":\"523.54133999999999\",\"valueText\":\"291.17694999999998\"},{\"temperatureCell\":\"E12\",\"valueCell\":\"F12\",\"temperatureText\":\"548.49870999999996\",\"valueText\":\"303.32296000000002\"},{\"temperatureCell\":\"E13\",\"valueCell\":\"F13\",\"temperatureText\":\"573.39478999999994\",\"valueText\":\"314.07832000000002\"},{\"temperatureCell\":\"E14\",\"valueCell\":\"F14\",\"temperatureText\":\"598.18973000000005\",\"valueText\":\"324.35701\"},{\"temperatureCell\":\"E15\",\"valueCell\":\"F15\",\"temperatureText\":\"623.13982999999996\",\"valueText\":\"333.16831999999999\"},{\"temperatureCell\":\"E16\",\"valueCell\":\"F16\",\"temperatureText\":\"648.07312999999999\",\"valueText\":\"340.15091999999999\"},{\"temperatureCell\":\"E17\",\"valueCell\":\"F17\",\"temperatureText\":\"673.03804000000002\",\"valueText\":\"342.03251\"},{\"temperatureCell\":\"E18\",\"valueCell\":\"F18\",\"temperatureText\":\"697.99467000000004\",\"valueText\":\"341.77537000000001\"},{\"temperatureCell\":\"E19\",\"valueCell\":\"F19\",\"temperatureText\":\"723.03534000000002\",\"valueText\":\"335.49853999999999\"},{\"temperatureCell\":\"E20\",\"valueCell\":\"F20\",\"temperatureText\":\"748.11796000000004\",\"valueText\":\"324.05473999999998\"},{\"temperatureCell\":\"E21\",\"valueCell\":\"F21\",\"temperatureText\":\"763.125\",\"valueText\":\"311.56427000000002\"},{\"temperatureCell\":\"E22\",\"valueCell\":\"F22\",\"temperatureText\":\"773.13823000000002\",\"valueText\":\"294.70107999999999\"},{\"temperatureCell\":\"E23\",\"valueCell\":\"F23\",\"temperatureText\":\"783.21932000000004\",\"valueText\":\"268.60032000000001\"}]},\"conductivity\":{\"sheet\":\"Figure 5a\",\"label\":\"Electrical conductivity (x=0.03, purified, s cm-1)\",\"unit\":\"S/cm\",\"cells\":[{\"temperatureCell\":\"E2\",\"valueCell\":\"F2\",\"temperatureText\":\"311.74822999999998\",\"valueText\":\"85.056190000000001\"},{\"temperatureCell\":\"E3\",\"valueCell\":\"F3\",\"temperatureText\":\"324.36873000000003\",\"valueText\":\"93.982079999999996\"},{\"temperatureCell\":\"E4\",\"valueCell\":\"F4\",\"temperatureText\":\"348.83184999999997\",\"valueText\":\"115.49875\"},{\"temperatureCell\":\"E5\",\"valueCell\":\"F5\",\"temperatureText\":\"373.28026999999997\",\"valueText\":\"130.83574999999999\"},{\"temperatureCell\":\"E6\",\"valueCell\":\"F6\",\"temperatureText\":\"397.98968000000002\",\"valueText\":\"138.49435\"},{\"temperatureCell\":\"E7\",\"valueCell\":\"F7\",\"temperatureText\":\"422.92556000000002\",\"valueText\":\"140.14588000000001\"},{\"temperatureCell\":\"E8\",\"valueCell\":\"F8\",\"temperatureText\":\"448.03021000000001\",\"valueText\":\"137.01515000000001\"},{\"temperatureCell\":\"E9\",\"valueCell\":\"F9\",\"temperatureText\":\"473.29140000000001\",\"valueText\":\"131.11555999999999\"},{\"temperatureCell\":\"E10\",\"valueCell\":\"F10\",\"temperatureText\":\"498.50117999999998\",\"valueText\":\"122.99831\"},{\"temperatureCell\":\"E11\",\"valueCell\":\"F11\",\"temperatureText\":\"523.54133999999999\",\"valueText\":\"113.22939\"},{\"temperatureCell\":\"E12\",\"valueCell\":\"F12\",\"temperatureText\":\"548.49870999999996\",\"valueText\":\"102.34994\"},{\"temperatureCell\":\"E13\",\"valueCell\":\"F13\",\"temperatureText\":\"573.39478999999994\",\"valueText\":\"91.866169999999997\"},{\"temperatureCell\":\"E14\",\"valueCell\":\"F14\",\"temperatureText\":\"598.18973000000005\",\"valueText\":\"82.810280000000006\"},{\"temperatureCell\":\"E15\",\"valueCell\":\"F15\",\"temperatureText\":\"623.13982999999996\",\"valueText\":\"75.803579999999997\"},{\"temperatureCell\":\"E16\",\"valueCell\":\"F16\",\"temperatureText\":\"648.07312999999999\",\"valueText\":\"71.673990000000003\"},{\"temperatureCell\":\"E17\",\"valueCell\":\"F17\",\"temperatureText\":\"673.03804000000002\",\"valueText\":\"70.126800000000003\"},{\"temperatureCell\":\"E18\",\"valueCell\":\"F18\",\"temperatureText\":\"697.99467000000004\",\"valueText\":\"71.134349999999998\"},{\"temperatureCell\":\"E19\",\"valueCell\":\"F19\",\"temperatureText\":\"723.03534000000002\",\"valueText\":\"74.694199999999995\"},{\"temperatureCell\":\"E20\",\"valueCell\":\"F20\",\"temperatureText\":\"748.11796000000004\",\"valueText\":\"78.602350000000001\"},{\"temperatureCell\":\"E21\",\"valueCell\":\"F21\",\"temperatureText\":\"763.125\",\"valueText\":\"87.103359999999995\"},{\"temperatureCell\":\"E22\",\"valueCell\":\"F22\",\"temperatureText\":\"773.13823000000002\",\"valueText\":\"97.236050000000006\"},{\"temperatureCell\":\"E23\",\"valueCell\":\"F23\",\"temperatureText\":\"783.21932000000004\",\"valueText\":\"117.95636\"}]}},\"thermalObservation\":{\"sheet\":\"Figure 4f\",\"label\":\"SNU-1\",\"class\":\"Purified nominal Na0.03Sn0.965Se polycrystalline, parallel to SPS direction\",\"quantity\":\"total thermal conductivity\",\"unit\":\"W/(m*K)\",\"unitBasis\":\"Article Fig. 4 caption and text identify ten independent Na0.03Sn0.965Se specimens and total kappa; sheet header does not repeat unit.\",\"method\":\"Authors calculate total conductivity from diffusivity, DSC heat capacity and density.\",\"boundary\":null,\"association\":\"Independent SNU specimen; no physical identity or electrical specimen join established.\",\"cells\":[{\"temperatureCell\":\"A2\",\"valueCell\":\"B2\",\"temperatureText\":\"302.3\",\"valueText\":\"0.66976000000000002\"},{\"temperatureCell\":\"A3\",\"valueCell\":\"B3\",\"temperatureText\":\"322.39999999999998\",\"valueText\":\"0.64112999999999998\"},{\"temperatureCell\":\"A4\",\"valueCell\":\"B4\",\"temperatureText\":\"373.8\",\"valueText\":\"0.53879999999999995\"},{\"temperatureCell\":\"A5\",\"valueCell\":\"B5\",\"temperatureText\":\"423.4\",\"valueText\":\"0.46496999999999999\"},{\"temperatureCell\":\"A6\",\"valueCell\":\"B6\",\"temperatureText\":\"473.3\",\"valueText\":\"0.40650999999999998\"},{\"temperatureCell\":\"A7\",\"valueCell\":\"B7\",\"temperatureText\":\"523.29999999999995\",\"valueText\":\"0.34714\"},{\"temperatureCell\":\"A8\",\"valueCell\":\"B8\",\"temperatureText\":\"573.29999999999995\",\"valueText\":\"0.29492000000000002\"},{\"temperatureCell\":\"A9\",\"valueCell\":\"B9\",\"temperatureText\":\"623.4\",\"valueText\":\"0.25956000000000001\"},{\"temperatureCell\":\"A10\",\"valueCell\":\"B10\",\"temperatureText\":\"673.4\",\"valueText\":\"0.23333000000000001\"},{\"temperatureCell\":\"A11\",\"valueCell\":\"B11\",\"temperatureText\":\"723.5\",\"valueText\":\"0.21451000000000001\"},{\"temperatureCell\":\"A12\",\"valueCell\":\"B12\",\"temperatureText\":\"773.5\",\"valueText\":\"0.21632999999999999\"},{\"temperatureCell\":\"A13\",\"valueCell\":\"B13\",\"temperatureText\":\"783.3\",\"valueText\":\"0.21478\"}]},\"publishedPFPreview\":{\"sheet\":\"Figure 5c\",\"label\":\"PF (x=0.03, purified)\",\"unit\":\"uW/(cm*K^2)\",\"scope\":\"First 14 cached source rows only; author-calculated PF, documentary, not independent measured PF.\",\"cells\":[{\"temperatureCell\":\"E2\",\"valueCell\":\"F2\",\"temperatureText\":\"311.74822999999998\",\"valueText\":\"3.09735\"},{\"temperatureCell\":\"E3\",\"valueCell\":\"F3\",\"temperatureText\":\"324.36873000000003\",\"valueText\":\"3.7807300000000001\"},{\"temperatureCell\":\"E4\",\"valueCell\":\"F4\",\"temperatureText\":\"348.83184999999997\",\"valueText\":\"5.1134199999999996\"},{\"temperatureCell\":\"E5\",\"valueCell\":\"F5\",\"temperatureText\":\"373.28026999999997\",\"valueText\":\"6.3648100000000003\"},{\"temperatureCell\":\"E6\",\"valueCell\":\"F6\",\"temperatureText\":\"397.98968000000002\",\"valueText\":\"7.32822\"},{\"temperatureCell\":\"E7\",\"valueCell\":\"F7\",\"temperatureText\":\"422.92556000000002\",\"valueText\":\"8.2643000000000004\"},{\"temperatureCell\":\"E8\",\"valueCell\":\"F8\",\"temperatureText\":\"448.03021000000001\",\"valueText\":\"9.0044699999999995\"},{\"temperatureCell\":\"E9\",\"valueCell\":\"F9\",\"temperatureText\":\"473.29140000000001\",\"valueText\":\"9.3810199999999995\"},{\"temperatureCell\":\"E10\",\"valueCell\":\"F10\",\"temperatureText\":\"498.50117999999998\",\"valueText\":\"9.6202299999999994\"},{\"temperatureCell\":\"E11\",\"valueCell\":\"F11\",\"temperatureText\":\"523.54133999999999\",\"valueText\":\"9.6000399999999999\"},{\"temperatureCell\":\"E12\",\"valueCell\":\"F12\",\"temperatureText\":\"548.49870999999996\",\"valueText\":\"9.4166899999999991\"},{\"temperatureCell\":\"E13\",\"valueCell\":\"F13\",\"temperatureText\":\"573.39478999999994\",\"valueText\":\"9.0621600000000004\"},{\"temperatureCell\":\"E14\",\"valueCell\":\"F14\",\"temperatureText\":\"598.18973000000005\",\"valueText\":\"8.7122600000000006\"},{\"temperatureCell\":\"E15\",\"valueCell\":\"F15\",\"temperatureText\":\"623.13982999999996\",\"valueText\":\"8.4142799999999998\"}]},\"limits\":[\"Figure 4e workbook sheet contains Cp, contrary to article caption identifying total kappa; not used.\",\"No common exact temperature across all three selected curves; no interpolation or extrapolation.\",\"Thermal electrical boundary, per-point combined uncertainty and exact carrier concentration unknown.\",\"No scientific admission, unique specimen or device-performance claim.\"]}";
export const zhouSnSeSourceSnapshot = deepFreeze(JSON.parse(zhouSnSeSourceSnapshotJson));
export const zhouSnSeElectricalCurveInputs = deepFreeze([
  {
    "schemaVersion": 1,
    "id": "10.1038-s41563-021-01064-6-Na003Sn0965Se-seebeck",
    "quantity": "seebeck",
    "unit": "uV/K",
    "temperatureUnit": "K",
    "identity": {
      "source": {
        "id": "10.1038/s41563-021-01064-6",
        "version": "PMC8463294.1:electrical-class-v1",
        "sha256": "4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3",
        "origin": "declared-source"
      },
      "paperId": "10.1038/s41563-021-01064-6",
      "specimenId": "source-local:PMC8463294.1:Na0.03Sn0.965Se:purified:parallel-SPS:electrical-class"
    },
    "context": {
      "direction": "parallel to SPS pressing direction",
      "tensorConvention": "direction-resolved longitudinal scalar; no isotropy inferred",
      "carrierType": "p",
      "carrierConcentration": null,
      "dopingModel": null,
      "form": "purified nominal Na0.03Sn0.965Se polycrystalline class",
      "measurementBasis": "source-local:PMC8463294.1:Fig5a-b:simultaneous-electrical-class"
    },
    "method": {
      "id": "zhou-2021-seebeck-sba458",
      "version": "doi:10.1038/s41563-021-01064-6; simultaneous S and electrical conductivity; Figure 5b purified x=0.03"
    },
    "relaxation": {
      "kind": "measured",
      "tauSeconds": null,
      "modelId": null
    },
    "electricalBoundary": null,
    "interpolation": "none",
    "uncertainty": {
      "kind": "unknown"
    },
    "samples": [
      {
        "temperature": 311.74823,
        "value": 190.82817
      },
      {
        "temperature": 324.36873,
        "value": 200.56961
      },
      {
        "temperature": 348.83185,
        "value": 210.41025
      },
      {
        "temperature": 373.28027,
        "value": 220.56141
      },
      {
        "temperature": 397.98968,
        "value": 230.0293
      },
      {
        "temperature": 422.92556,
        "value": 242.83594
      },
      {
        "temperature": 448.03021,
        "value": 256.35681
      },
      {
        "temperature": 473.2914,
        "value": 267.4841
      },
      {
        "temperature": 498.50118,
        "value": 279.66826
      },
      {
        "temperature": 523.54134,
        "value": 291.17695
      },
      {
        "temperature": 548.49871,
        "value": 303.32296
      },
      {
        "temperature": 573.39479,
        "value": 314.07832
      },
      {
        "temperature": 598.18973,
        "value": 324.35701
      },
      {
        "temperature": 623.13983,
        "value": 333.16832
      },
      {
        "temperature": 648.07313,
        "value": 340.15092
      },
      {
        "temperature": 673.03804,
        "value": 342.03251
      },
      {
        "temperature": 697.99467,
        "value": 341.77537
      },
      {
        "temperature": 723.03534,
        "value": 335.49854
      },
      {
        "temperature": 748.11796,
        "value": 324.05474
      },
      {
        "temperature": 763.125,
        "value": 311.56427
      },
      {
        "temperature": 773.13823,
        "value": 294.70108
      },
      {
        "temperature": 783.21932,
        "value": 268.60032
      }
    ]
  },
  {
    "schemaVersion": 1,
    "id": "10.1038-s41563-021-01064-6-Na003Sn0965Se-conductivity",
    "quantity": "conductivity",
    "unit": "S/cm",
    "temperatureUnit": "K",
    "identity": {
      "source": {
        "id": "10.1038/s41563-021-01064-6",
        "version": "PMC8463294.1:electrical-class-v1",
        "sha256": "4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3",
        "origin": "declared-source"
      },
      "paperId": "10.1038/s41563-021-01064-6",
      "specimenId": "source-local:PMC8463294.1:Na0.03Sn0.965Se:purified:parallel-SPS:electrical-class"
    },
    "context": {
      "direction": "parallel to SPS pressing direction",
      "tensorConvention": "direction-resolved longitudinal scalar; no isotropy inferred",
      "carrierType": "p",
      "carrierConcentration": null,
      "dopingModel": null,
      "form": "purified nominal Na0.03Sn0.965Se polycrystalline class",
      "measurementBasis": "source-local:PMC8463294.1:Fig5a-b:simultaneous-electrical-class"
    },
    "method": {
      "id": "zhou-2021-conductivity-sba458",
      "version": "doi:10.1038/s41563-021-01064-6; simultaneous S and electrical conductivity; Figure 5a purified x=0.03"
    },
    "relaxation": {
      "kind": "measured",
      "tauSeconds": null,
      "modelId": null
    },
    "electricalBoundary": null,
    "interpolation": "none",
    "uncertainty": {
      "kind": "unknown"
    },
    "samples": [
      {
        "temperature": 311.74823,
        "value": 85.05619
      },
      {
        "temperature": 324.36873,
        "value": 93.98208
      },
      {
        "temperature": 348.83185,
        "value": 115.49875
      },
      {
        "temperature": 373.28027,
        "value": 130.83575
      },
      {
        "temperature": 397.98968,
        "value": 138.49435
      },
      {
        "temperature": 422.92556,
        "value": 140.14588
      },
      {
        "temperature": 448.03021,
        "value": 137.01515
      },
      {
        "temperature": 473.2914,
        "value": 131.11556
      },
      {
        "temperature": 498.50118,
        "value": 122.99831
      },
      {
        "temperature": 523.54134,
        "value": 113.22939
      },
      {
        "temperature": 548.49871,
        "value": 102.34994
      },
      {
        "temperature": 573.39479,
        "value": 91.86617
      },
      {
        "temperature": 598.18973,
        "value": 82.81028
      },
      {
        "temperature": 623.13983,
        "value": 75.80358
      },
      {
        "temperature": 648.07313,
        "value": 71.67399
      },
      {
        "temperature": 673.03804,
        "value": 70.1268
      },
      {
        "temperature": 697.99467,
        "value": 71.13435
      },
      {
        "temperature": 723.03534,
        "value": 74.6942
      },
      {
        "temperature": 748.11796,
        "value": 78.60235
      },
      {
        "temperature": 763.125,
        "value": 87.10336
      },
      {
        "temperature": 773.13823,
        "value": 97.23605
      },
      {
        "temperature": 783.21932,
        "value": 117.95636
      }
    ]
  }
]);
