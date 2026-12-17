// Attributed source-class selection. Thermal conductivity is author-derived; boundary unknown.
const deepFreeze = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) deepFreeze(child); Object.freeze(value); } return value; };
export const nguyenSnSeSourceSnapshotSha256 = "20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c";
export const nguyenSnSeSourceSnapshotJson = "{\"schemaVersion\":1,\"scope\":\"Attributed source-class reference; not a unique physical specimen or scientific admission.\",\"citation\":\"Van Quang Nguyen, Thi Huong Nguyen, Van Thiet Duong, Ji Eun Lee, Su-Dong Park, Jae Yong Song, Hyun-Min Park, Anh Tuan Duong, Sunglae Cho, Thermoelectric Properties of Hot-Pressed Bi-Doped n-Type Polycrystalline SnSe, Nanoscale Research Letters 13, 200 (2018).\",\"doi\":\"10.1186/s11671-018-2500-y\",\"article\":\"https://pmc.ncbi.nlm.nih.gov/articles/PMC6035122/\",\"metadata\":\"https://pmc-oa-opendata.s3.amazonaws.com/PMC6035122.1/PMC6035122.1.json\",\"version\":\"PMC6035122.1 published article; NLM metadata reports CC BY, not retracted.\",\"rights\":\"Article states CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ ; credit authors and source, identify selection. NLM PMC Open Access cloud is distributor, not endorser.\",\"workbook\":{\"url\":\"https://pmc-oa-opendata.s3.amazonaws.com/PMC6035122.1/11671_2018_2500_MOESM1_ESM.xlsx?md5=8ee93fa4d68f2a5ef9bf57ede107f5cd\",\"sha256\":\"e4616b7b3e3abd7572637700ab730097c292e862465bedb49cab7e325436dd18\",\"bytes\":201370,\"md5\":\"8ee93fa4d68f2a5ef9bf57ede107f5cd\",\"metadataURL\":\"s3://pmc-oa-opendata/PMC6035122.1/11671_2018_2500_MOESM1_ESM.xlsx?md5=8ee93fa4d68f2a5ef9bf57ede107f5cd\"},\"class\":\"Nominal SnSe:Bi 6% hot-pressed polycrystalline sample class; parallel to pressing direction. No unique shared physical coupon claimed.\",\"units\":{\"temperature\":\"K\",\"thermal\":\"W/(m*K)\",\"conductivity\":\"S/cm\",\"seebeck\":\"uV/K\"},\"sheets\":{\"thermal\":\"Thermal conductivity\",\"conductivity\":\"electrical conductivity\",\"seebeck\":\"Seebeck coefficient\"},\"method\":\"Article Characterizations: S and electrical conductivity simultaneously collected under Ar by collinear four-probe; thermal diffusivity by laser flash, density from dimensions and mass, heat capacity taken from Sassi and linearly extrapolated; authors calculate total conductivity as D Cp rho. Reported density for Bi 6%: 6.11 g/cm3.\",\"limits\":[\"Separate transport bars and thermal specimens; source-class association only.\",\"Thermal electrical boundary, carrier concentration, pointwise uncertainty and covariance are unknown.\",\"The authors describe bipolar transport and report a Bi secondary phase in XRD.\",\"Cached numeric cell text selected without evaluating formulas or external links; no interpolation.\",\"Reported PF and ZT are author-derived, not independent measurements.\",\"Targeted DOI and title search found no correction or retraction notice; absence is not established.\"],\"rows\":[{\"conductivity\":{\"value\":{\"cell\":\"P27\",\"text\":\"0.14441999999999999\"},\"temperature\":{\"cell\":\"M27\",\"text\":\"298\"}},\"seebeck\":{\"value\":{\"cell\":\"R6\",\"text\":\"-103.76585\"},\"temperature\":{\"cell\":\"O6\",\"text\":\"298\"}},\"thermal\":{\"value\":{\"cell\":\"M8\",\"text\":\"0.78490000000000004\"},\"temperature\":{\"cell\":\"L8\",\"text\":\"298\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P28\",\"text\":\"0.1754\"},\"temperature\":{\"cell\":\"M28\",\"text\":\"323\"}},\"seebeck\":{\"value\":{\"cell\":\"R7\",\"text\":\"-113.81\"},\"temperature\":{\"cell\":\"O7\",\"text\":\"323\"}},\"thermal\":{\"value\":{\"cell\":\"M9\",\"text\":\"0.74780000000000002\"},\"temperature\":{\"cell\":\"L9\",\"text\":\"323\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P29\",\"text\":\"0.35113\"},\"temperature\":{\"cell\":\"M29\",\"text\":\"373\"}},\"seebeck\":{\"value\":{\"cell\":\"R8\",\"text\":\"-154.97\"},\"temperature\":{\"cell\":\"O8\",\"text\":\"373\"}},\"thermal\":{\"value\":{\"cell\":\"M10\",\"text\":\"0.68010999999999999\"},\"temperature\":{\"cell\":\"L10\",\"text\":\"373\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P30\",\"text\":\"0.47766999999999998\"},\"temperature\":{\"cell\":\"M30\",\"text\":\"423\"}},\"seebeck\":{\"value\":{\"cell\":\"R9\",\"text\":\"-195.01463000000001\"},\"temperature\":{\"cell\":\"O9\",\"text\":\"423\"}},\"thermal\":{\"value\":{\"cell\":\"M11\",\"text\":\"0.61853000000000002\"},\"temperature\":{\"cell\":\"L11\",\"text\":\"423\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P31\",\"text\":\"0.67215999999999998\"},\"temperature\":{\"cell\":\"M31\",\"text\":\"473\"}},\"seebeck\":{\"value\":{\"cell\":\"R10\",\"text\":\"-208.49780000000001\"},\"temperature\":{\"cell\":\"O10\",\"text\":\"473\"}},\"thermal\":{\"value\":{\"cell\":\"M12\",\"text\":\"0.57408000000000003\"},\"temperature\":{\"cell\":\"L12\",\"text\":\"473\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P32\",\"text\":\"1.04375\"},\"temperature\":{\"cell\":\"M32\",\"text\":\"523\"}},\"seebeck\":{\"value\":{\"cell\":\"R11\",\"text\":\"-167.44390000000001\"},\"temperature\":{\"cell\":\"O11\",\"text\":\"523\"}},\"thermal\":{\"value\":{\"cell\":\"M13\",\"text\":\"0.54110000000000003\"},\"temperature\":{\"cell\":\"L13\",\"text\":\"523\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P33\",\"text\":\"1.68533\"},\"temperature\":{\"cell\":\"M33\",\"text\":\"573\"}},\"seebeck\":{\"value\":{\"cell\":\"R12\",\"text\":\"-195.47415000000001\"},\"temperature\":{\"cell\":\"O12\",\"text\":\"573\"}},\"thermal\":{\"value\":{\"cell\":\"M14\",\"text\":\"0.54754999999999998\"},\"temperature\":{\"cell\":\"L14\",\"text\":\"573\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P34\",\"text\":\"2.6505000000000001\"},\"temperature\":{\"cell\":\"M34\",\"text\":\"623\"}},\"seebeck\":{\"value\":{\"cell\":\"R13\",\"text\":\"-213.22683000000001\"},\"temperature\":{\"cell\":\"O13\",\"text\":\"623\"}},\"thermal\":{\"value\":{\"cell\":\"M15\",\"text\":\"0.5464\"},\"temperature\":{\"cell\":\"L15\",\"text\":\"623\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P35\",\"text\":\"4.0065299999999997\"},\"temperature\":{\"cell\":\"M35\",\"text\":\"673\"}},\"seebeck\":{\"value\":{\"cell\":\"R14\",\"text\":\"-198.35267999999999\"},\"temperature\":{\"cell\":\"O14\",\"text\":\"673\"}},\"thermal\":{\"value\":{\"cell\":\"M16\",\"text\":\"0.54659999999999997\"},\"temperature\":{\"cell\":\"L16\",\"text\":\"673\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P36\",\"text\":\"5.7229099999999997\"},\"temperature\":{\"cell\":\"M36\",\"text\":\"723\"}},\"seebeck\":{\"value\":{\"cell\":\"R15\",\"text\":\"-182.72901999999999\"},\"temperature\":{\"cell\":\"O15\",\"text\":\"723\"}},\"thermal\":{\"value\":{\"cell\":\"M17\",\"text\":\"0.54440999999999995\"},\"temperature\":{\"cell\":\"L17\",\"text\":\"723\"}}},{\"conductivity\":{\"value\":{\"cell\":\"P37\",\"text\":\"6.9877599999999997\"},\"temperature\":{\"cell\":\"M37\",\"text\":\"773\"}},\"seebeck\":{\"value\":{\"cell\":\"R16\",\"text\":\"-149.99122\"},\"temperature\":{\"cell\":\"O16\",\"text\":\"773\"}},\"thermal\":{\"value\":{\"cell\":\"M18\",\"text\":\"0.57101999999999997\"},\"temperature\":{\"cell\":\"L18\",\"text\":\"773\"}}}]}";
export const nguyenSnSeSourceSnapshot = deepFreeze(JSON.parse(nguyenSnSeSourceSnapshotJson));
export const nguyenSnSeCurveInputs = deepFreeze([
  {
    "schemaVersion": 1,
    "id": "nguyen-2018-seebeck",
    "quantity": "seebeck",
    "unit": "uV/K",
    "temperatureUnit": "K",
    "identity": {
      "source": {
        "id": "10.1186/s11671-018-2500-y",
        "version": "PMC6035122.1:parallel-Bi6-class-v1",
        "sha256": "20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c",
        "origin": "declared-source"
      },
      "paperId": "10.1186/s11671-018-2500-y",
      "specimenId": "source-local:PMC6035122.1:SnSe-Bi6:parallel-hot-press:class"
    },
    "context": {
      "direction": "parallel to hot-press pressing direction",
      "tensorConvention": "direction-resolved longitudinal scalar; no isotropy inferred",
      "carrierType": "n",
      "carrierConcentration": null,
      "dopingModel": null,
      "form": "nominal Bi 6% hot-pressed polycrystalline SnSe class",
      "measurementBasis": "source-local:PMC6035122.1:parallel-Bi6:transport-class"
    },
    "method": {
      "id": "nguyen-2018-seebeck",
      "version": "Simultaneous collinear four-probe under Ar"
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
        "temperature": 298,
        "value": -103.76585
      },
      {
        "temperature": 323,
        "value": -113.81
      },
      {
        "temperature": 373,
        "value": -154.97
      },
      {
        "temperature": 423,
        "value": -195.01463
      },
      {
        "temperature": 473,
        "value": -208.4978
      },
      {
        "temperature": 523,
        "value": -167.4439
      },
      {
        "temperature": 573,
        "value": -195.47415
      },
      {
        "temperature": 623,
        "value": -213.22683
      },
      {
        "temperature": 673,
        "value": -198.35268
      },
      {
        "temperature": 723,
        "value": -182.72902
      },
      {
        "temperature": 773,
        "value": -149.99122
      }
    ]
  },
  {
    "schemaVersion": 1,
    "id": "nguyen-2018-conductivity",
    "quantity": "conductivity",
    "unit": "S/cm",
    "temperatureUnit": "K",
    "identity": {
      "source": {
        "id": "10.1186/s11671-018-2500-y",
        "version": "PMC6035122.1:parallel-Bi6-class-v1",
        "sha256": "20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c",
        "origin": "declared-source"
      },
      "paperId": "10.1186/s11671-018-2500-y",
      "specimenId": "source-local:PMC6035122.1:SnSe-Bi6:parallel-hot-press:class"
    },
    "context": {
      "direction": "parallel to hot-press pressing direction",
      "tensorConvention": "direction-resolved longitudinal scalar; no isotropy inferred",
      "carrierType": "n",
      "carrierConcentration": null,
      "dopingModel": null,
      "form": "nominal Bi 6% hot-pressed polycrystalline SnSe class",
      "measurementBasis": "source-local:PMC6035122.1:parallel-Bi6:transport-class"
    },
    "method": {
      "id": "nguyen-2018-conductivity",
      "version": "Simultaneous collinear four-probe under Ar"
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
        "temperature": 298,
        "value": 0.14442
      },
      {
        "temperature": 323,
        "value": 0.1754
      },
      {
        "temperature": 373,
        "value": 0.35113
      },
      {
        "temperature": 423,
        "value": 0.47767
      },
      {
        "temperature": 473,
        "value": 0.67216
      },
      {
        "temperature": 523,
        "value": 1.04375
      },
      {
        "temperature": 573,
        "value": 1.68533
      },
      {
        "temperature": 623,
        "value": 2.6505
      },
      {
        "temperature": 673,
        "value": 4.00653
      },
      {
        "temperature": 723,
        "value": 5.72291
      },
      {
        "temperature": 773,
        "value": 6.98776
      }
    ]
  },
  {
    "schemaVersion": 1,
    "id": "nguyen-2018-total-kappa",
    "quantity": "kappa-total",
    "unit": "W/(m*K)",
    "temperatureUnit": "K",
    "identity": {
      "source": {
        "id": "10.1186/s11671-018-2500-y",
        "version": "PMC6035122.1:parallel-Bi6-class-v1",
        "sha256": "20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c",
        "origin": "declared-source"
      },
      "paperId": "10.1186/s11671-018-2500-y",
      "specimenId": "source-local:PMC6035122.1:SnSe-Bi6:parallel-hot-press:class"
    },
    "context": {
      "direction": "parallel to hot-press pressing direction",
      "tensorConvention": "direction-resolved longitudinal scalar; no isotropy inferred",
      "carrierType": "n",
      "carrierConcentration": null,
      "dopingModel": null,
      "form": "nominal Bi 6% hot-pressed polycrystalline SnSe class",
      "measurementBasis": "source-local:PMC6035122.1:parallel-Bi6:transport-class"
    },
    "method": {
      "id": "nguyen-2018-total-kappa",
      "version": "Authors calculate D Cp rho; Cp borrowed and extrapolated"
    },
    "relaxation": {
      "kind": "not-applicable",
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
        "temperature": 298,
        "value": 0.7849
      },
      {
        "temperature": 323,
        "value": 0.7478
      },
      {
        "temperature": 373,
        "value": 0.68011
      },
      {
        "temperature": 423,
        "value": 0.61853
      },
      {
        "temperature": 473,
        "value": 0.57408
      },
      {
        "temperature": 523,
        "value": 0.5411
      },
      {
        "temperature": 573,
        "value": 0.54755
      },
      {
        "temperature": 623,
        "value": 0.5464
      },
      {
        "temperature": 673,
        "value": 0.5466
      },
      {
        "temperature": 723,
        "value": 0.54441
      },
      {
        "temperature": 773,
        "value": 0.57102
      }
    ]
  }
]);
