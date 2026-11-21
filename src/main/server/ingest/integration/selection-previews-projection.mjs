import * as layout from '#server/paths.mjs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { formalPlayerEvidenceStreams } from "./selection-evidence.mjs";

// Share the pinned JSON identities with the browser without executing client
// code or trusting names/descriptions supplied by a capture.
const { faces } = JSON.parse(readFileSync(layout.webPath("data/battlegrounds-card-visuals.json"), 'utf8'));
const byDbf = new Map(Object.entries(faces).filter(([, face]) => Number.isSafeInteger(face.dbfId))
  .map(([cardId, face]) => [face.dbfId, { cardId, ...face }]));
// Exact heroPowerDbfId relationships from HearthstoneJSON build 254477,
// SHA256 7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838.
// Hero skins and legacy IDs must not infer a skill from a CardID suffix.
const heroPowers = Object.freeze({"BG20_HERO_100":80229,"BG20_HERO_100_SKIN_A4":80229,"BG20_HERO_100_SKIN_B":80229,"BG20_HERO_100_SKIN_C":80229,"BG20_HERO_100_SKIN_D":80229,"BG20_HERO_100_SKIN_E":80229,"BG20_HERO_100_SKIN_F":80229,"BG20_HERO_100_SKIN_G":80229,"BG20_HERO_101":70957,"BG20_HERO_101_SKIN_A":70957,"BG20_HERO_101_SKIN_B":70957,"BG20_HERO_101_SKIN_C":70957,"BG20_HERO_101_SKIN_D2":70957,"BG20_HERO_101_SKIN_E4":70957,"BG20_HERO_101_SKIN_F":70957,"BG20_HERO_101_SKIN_G":70957,"BG20_HERO_101_SKIN_H":70957,"BG20_HERO_102":71455,"BG20_HERO_102_SKIN_A":71455,"BG20_HERO_102_SKIN_B":71455,"BG20_HERO_102_SKIN_C":71455,"BG20_HERO_102_SKIN_D":71455,"BG20_HERO_102_SKIN_E4":71455,"BG20_HERO_103":71459,"BG20_HERO_103_SKIN_A":71459,"BG20_HERO_103_SKIN_B2":71459,"BG20_HERO_103_SKIN_C4":71459,"BG20_HERO_201":71464,"BG20_HERO_201_SKIN_A":71464,"BG20_HERO_201_SKIN_B":71464,"BG20_HERO_201_SKIN_C":71464,"BG20_HERO_201_SKIN_D":71464,"BG20_HERO_202":71909,"BG20_HERO_202_SKIN_A":71909,"BG20_HERO_202_SKIN_B4":71909,"BG20_HERO_202_SKIN_C":71909,"BG20_HERO_202_SKIN_D":71909,"BG20_HERO_202_SKIN_E":71909,"BG20_HERO_202_SKIN_F":71909,"BG20_HERO_242":68130,"BG20_HERO_242_SKIN_A":68130,"BG20_HERO_242_SKIN_B":68130,"BG20_HERO_242_SKIN_C":68130,"BG20_HERO_242_SKIN_D":68130,"BG20_HERO_280":104875,"BG20_HERO_280_SKIN_A":104875,"BG20_HERO_280_SKIN_B2":104875,"BG20_HERO_280_SKIN_C3":104875,"BG20_HERO_280_SKIN_D":104875,"BG20_HERO_280_SKIN_E":104875,"BG20_HERO_282":77911,"BG20_HERO_282_SKIN_A":77911,"BG20_HERO_282_SKIN_B":77911,"BG20_HERO_282_SKIN_C4":77911,"BG20_HERO_282_SKIN_D":77911,"BG20_HERO_282_SKIN_E":77911,"BG20_HERO_282_SKIN_F":77911,"BG20_HERO_282_SKIN_G":77911,"BG20_HERO_283":75703,"BG20_HERO_283_SKIN_A":75703,"BG20_HERO_283_SKIN_B2":75703,"BG20_HERO_283_SKIN_C3":75703,"BG20_HERO_283_SKIN_D4":75703,"BG20_HERO_283_SKIN_E":75703,"BG20_HERO_283_SKIN_F":75703,"BG20_HERO_283_SKIN_G":75703,"BG20_HERO_283_SKIN_H":75703,"BG20_HERO_301":71914,"BG20_HERO_301_SKIN_A":71914,"BG20_HERO_301_SKIN_B":71914,"BG20_HERO_301_SKIN_C":71914,"BG20_HERO_301_SKIN_D2":71914,"BG20_HERO_301_SKIN_E":71914,"BG20_HERO_301_SKIN_F":71914,"BG20_HERO_301_SKIN_G":71914,"BG21_HERO_000":73941,"BG21_HERO_000_SKIN_A":73941,"BG21_HERO_000_SKIN_B2":73941,"BG21_HERO_000_SKIN_C4":73941,"BG21_HERO_000_SKIN_D":73941,"BG21_HERO_000_SKIN_E":73941,"BG21_HERO_000_SKIN_F":73941,"BG21_HERO_000_SKIN_G":73941,"BG21_HERO_000_SKIN_H":73941,"BG21_HERO_010":76563,"BG21_HERO_010_SKIN_A3":76563,"BG21_HERO_010_SKIN_B4":76563,"BG21_HERO_010_SKIN_C":76563,"BG21_HERO_010_SKIN_D":76563,"BG21_HERO_010_SKIN_E":76563,"BG21_HERO_020":77434,"BG21_HERO_020_SKIN_A2":77434,"BG21_HERO_020_SKIN_B":77434,"BG21_HERO_020_SKIN_C":77434,"BG21_HERO_020_SKIN_D":77434,"BG21_HERO_020_SKIN_E":77434,"BG21_HERO_020_SKIN_F":77434,"BG21_HERO_020_SKIN_G":77434,"BG21_HERO_020_SKIN_H":77434,"BG21_HERO_030":76520,"BG21_HERO_030_SKIN_A":76520,"BG21_HERO_030_SKIN_B3":76520,"BG21_HERO_030_SKIN_C":76520,"BG21_HERO_030_SKIN_D":76520,"BG21_HERO_030_SKIN_E":76520,"BG21_HERO_030_SKIN_F":76520,"BG21_HERO_030_SKIN_G":76520,"BG22_HERO_000":123150,"BG22_HERO_000_SKIN_A":123150,"BG22_HERO_000_SKIN_B":123150,"BG22_HERO_000_SKIN_C":123150,"BG22_HERO_000_SKIN_D":123150,"BG22_HERO_000_SKIN_E":123150,"BG22_HERO_001":79720,"BG22_HERO_001_SKIN_A":79720,"BG22_HERO_001_SKIN_B":79720,"BG22_HERO_001_SKIN_C":79720,"BG22_HERO_001_SKIN_D":79720,"BG22_HERO_001_SKIN_E":79720,"BG22_HERO_002":80244,"BG22_HERO_002_SKIN_A":80244,"BG22_HERO_002_SKIN_B":80244,"BG22_HERO_002_SKIN_C":80244,"BG22_HERO_002_SKIN_D":80244,"BG22_HERO_002_SKIN_E":80244,"BG22_HERO_003":80248,"BG22_HERO_003_SKIN_A":80248,"BG22_HERO_003_SKIN_B":80248,"BG22_HERO_003_SKIN_C":80248,"BG22_HERO_003_SKIN_D":80248,"BG22_HERO_003_SKIN_E":80248,"BG22_HERO_004":80539,"BG22_HERO_004_SKIN_A":80539,"BG22_HERO_004_SKIN_B":80539,"BG22_HERO_004_SKIN_C":80539,"BG22_HERO_004_SKIN_D":80539,"BG22_HERO_004_SKIN_E":80539,"BG22_HERO_004_SKIN_G":80539,"BG22_HERO_007":79619,"BG22_HERO_007_SKIN_A":79619,"BG22_HERO_007_SKIN_At":80007,"BG22_HERO_007_SKIN_B":79619,"BG22_HERO_007_SKIN_Bt":80007,"BG22_HERO_007_SKIN_C":79619,"BG22_HERO_007_SKIN_Ct":80007,"BG22_HERO_007_SKIN_D":79619,"BG22_HERO_007_SKIN_Dt":80007,"BG22_HERO_007t":80007,"BG22_HERO_200":81572,"BG22_HERO_200_SKIN_A":81572,"BG22_HERO_200_SKIN_B":81572,"BG22_HERO_200_SKIN_C":81572,"BG22_HERO_200_SKIN_D":81572,"BG22_HERO_200_SKIN_E":81572,"BG22_HERO_200_SKIN_F":81572,"BG22_HERO_201":81570,"BG22_HERO_201_SKIN_A":81570,"BG22_HERO_201_SKIN_B":81570,"BG22_HERO_201_SKIN_C":81570,"BG22_HERO_201_SKIN_D":81570,"BG22_HERO_201_SKIN_E":81570,"BG22_HERO_201_SKIN_F":81570,"BG22_HERO_305":82114,"BG22_HERO_305_SKIN_A4":82114,"BG22_HERO_305_SKIN_B":82114,"BG22_HERO_305_SKIN_C":82114,"BG22_HERO_305_SKIN_D":82114,"BG23_HERO_201":86014,"BG23_HERO_201_SKIN_A":86014,"BG23_HERO_201_SKIN_B":86014,"BG23_HERO_201_SKIN_C":86014,"BG23_HERO_201_SKIN_D":86014,"BG23_HERO_303":90403,"BG23_HERO_303_SKIN_A":90403,"BG23_HERO_303_SKIN_B":90403,"BG23_HERO_303_SKIN_C":90403,"BG23_HERO_303_SKIN_D":90403,"BG23_HERO_303_SKIN_E":90403,"BG23_HERO_304":85126,"BG23_HERO_304_SKIN_A":85126,"BG23_HERO_304_SKIN_B":85126,"BG23_HERO_304_SKIN_C":85126,"BG23_HERO_304_SKIN_D":85126,"BG23_HERO_304_SKIN_E":85126,"BG23_HERO_305":86292,"BG23_HERO_305_SKIN_A":86292,"BG23_HERO_305_SKIN_B":86292,"BG23_HERO_305_SKIN_C":86292,"BG23_HERO_305_SKIN_D":86292,"BG23_HERO_305_SKIN_E":86292,"BG23_HERO_306":89294,"BG24_HERO_100":92961,"BG24_HERO_100_SKIN_A":92961,"BG24_HERO_100_SKIN_B":92961,"BG24_HERO_100_SKIN_C":92961,"BG24_HERO_100_SKIN_D":92961,"BG24_HERO_100_SKIN_E":92961,"BG24_HERO_204":96872,"BG24_HERO_204_SKIN_A":96872,"BG24_HERO_204_SKIN_B":96872,"BG24_HERO_204_SKIN_C":96872,"BG24_HERO_204_SKIN_D":96872,"BG24_HERO_204_SKIN_E":96872,"BG25_HERO_100":97814,"BG25_HERO_100_SKIN_A":97814,"BG25_HERO_100_SKIN_B":97814,"BG25_HERO_100_SKIN_C":97814,"BG25_HERO_103":98728,"BG25_HERO_103_SKIN_A":98728,"BG25_HERO_103_SKIN_B":98728,"BG25_HERO_103_SKIN_C":98728,"BG25_HERO_103_SKIN_D":98728,"BG25_HERO_105":101346,"BG25_HERO_105_SKIN_A":101346,"BG25_HERO_105_SKIN_C":101346,"BG25_HERO_105_SKIN_D":101346,"BG25_HERO_105_SKIN_E":101346,"BG26_HERO_100_SKIN_A":101346,"BG26_HERO_101":101132,"BG26_HERO_102":103501,"BG26_HERO_102_SKIN_A":103501,"BG26_HERO_104":99034,"BG26_HERO_104_SKIN_A":99034,"BG27_HERO_801":104628,"BG27_HERO_801_SKIN_A":104628,"BG27_HERO_801_SKIN_C":104628,"BG27_HERO_801_SKIN_D":104628,"BG27_HERO_801_SKIN_E":104628,"BG28_HERO_400":105315,"BG28_HERO_400_SKIN_A":105315,"BG28_HERO_400_SKIN_B":105315,"BG28_HERO_400_SKIN_C":105315,"BG28_HERO_800":105432,"BG28_HERO_800_SKIN_A":105432,"BG28_HERO_801":110472,"BG28_HERO_801_SKIN_A":110472,"BG30_HERO_304":113311,"BG30_HERO_304_SKIN_A":113311,"BG30_HERO_304_SKIN_B":113311,"BG30_HERO_304_SKIN_C":113311,"BG31_HERO_003":116924,"BG31_HERO_003_SKIN_A":116924,"BG31_HERO_005":117410,"BG31_HERO_005_SKIN_A":117410,"BG31_HERO_006":117426,"BG31_HERO_006_SKIN_A":117426,"BG31_HERO_801":118681,"BG31_HERO_802":119196,"BG31_HERO_811":120362,"BG32_HERO_001":116921,"BG32_HERO_002":120650,"BG33_HERO_001":129164,"BG34_HERO_000":127697,"BG34_HERO_001":126538,"BG34_HERO_002":126533,"BG34_HERO_004":129174,"BG35_HERO_001":129685,"BG36_HERO_000":134503,"BG36_HERO_002":134505,"BG36_HERO_101":132581,"BG36_HERO_105":134010,"BGDUO_HERO_100":104569,"BGDUO_HERO_100_SKIN_A":104569,"BGDUO_HERO_101":104672,"BGDUO_HERO_101_SKIN_A":104672,"BGDUO_HERO_104":107184,"BGDUO_HERO_104_SKIN_A":107184,"BGDUO_HERO_104_SKIN_B":107184,"BGDUO_HERO_222":104983,"BGDUO_HERO_222_SKIN_A":104983,"BGDUO_HERO_222_SKIN_B":104983,"BGDUO_HERO_222_SKIN_C":104983,"BGDUO_HERO_223":104985,"BGDUO_HERO_223_SKIN_A":104985,"BGDUO_HERO_223_SKIN_B":104985,"BGDUO_HERO_223_SKIN_C":104985,"TB_BaconShop_HERO_01":57567,"TB_BaconShop_HERO_01_SKIN_A":57567,"TB_BaconShop_HERO_01_SKIN_B":57567,"TB_BaconShop_HERO_01_SKIN_C":57567,"TB_BaconShop_HERO_01_SKIN_D":57567,"TB_BaconShop_HERO_01_SKIN_E":57567,"TB_BaconShop_HERO_01_SKIN_F":57567,"TB_BaconShop_HERO_01_SKIN_G":57567,"TB_BaconShop_HERO_01_SKIN_H":57567,"TB_BaconShop_HERO_02":57555,"TB_BaconShop_HERO_02_SKIN_A":57555,"TB_BaconShop_HERO_02_SKIN_B":57555,"TB_BaconShop_HERO_02_SKIN_C":57555,"TB_BaconShop_HERO_02_SKIN_D":57555,"TB_BaconShop_HERO_02_SKIN_E":57555,"TB_BaconShop_HERO_02_SKIN_F":57555,"TB_BaconShop_HERO_08":61851,"TB_BaconShop_HERO_08_SKIN_A":61851,"TB_BaconShop_HERO_08_SKIN_B":61851,"TB_BaconShop_HERO_08_SKIN_C":61851,"TB_BaconShop_HERO_08_SKIN_D":61851,"TB_BaconShop_HERO_10":57559,"TB_BaconShop_HERO_10_SKIN_A":57559,"TB_BaconShop_HERO_10_SKIN_B":57559,"TB_BaconShop_HERO_10_SKIN_C":57559,"TB_BaconShop_HERO_10_SKIN_D":57559,"TB_BaconShop_HERO_10_SKIN_E":57559,"TB_BaconShop_HERO_10_SKIN_F":57559,"TB_BaconShop_HERO_10_Tutorial":57559,"TB_BaconShop_HERO_102_SKIN_F":71455,"TB_BaconShop_HERO_102_SKIN_G":71455,"TB_BaconShop_HERO_102_SKIN_H":71455,"TB_BaconShop_HERO_103_SKIN_D":71459,"TB_BaconShop_HERO_103_SKIN_E":71459,"TB_BaconShop_HERO_103_SKIN_F":71459,"TB_BaconShop_HERO_11":64424,"TB_BaconShop_HERO_11_SKIN_A":64424,"TB_BaconShop_HERO_11_SKIN_B":64424,"TB_BaconShop_HERO_11_SKIN_C":64424,"TB_BaconShop_HERO_11_SKIN_D":64424,"TB_BaconShop_HERO_11_SKIN_E":64424,"TB_BaconShop_HERO_11_SKIN_F":64424,"TB_BaconShop_HERO_11_Tutorial":64424,"TB_BaconShop_HERO_12":63127,"TB_BaconShop_HERO_12_SKIN_A":63127,"TB_BaconShop_HERO_12_SKIN_B":63127,"TB_BaconShop_HERO_12_SKIN_C":63127,"TB_BaconShop_HERO_12_SKIN_D":63127,"TB_BaconShop_HERO_12_SKIN_E":63127,"TB_BaconShop_HERO_12_SKIN_F":63127,"TB_BaconShop_HERO_12_SKIN_G":63127,"TB_BaconShop_HERO_12_SKIN_H":63127,"TB_BaconShop_HERO_14":59863,"TB_BaconShop_HERO_14_SKIN_A":59863,"TB_BaconShop_HERO_14_SKIN_B":59863,"TB_BaconShop_HERO_14_SKIN_C":59863,"TB_BaconShop_HERO_14_SKIN_D":59863,"TB_BaconShop_HERO_14_SKIN_E":59863,"TB_BaconShop_HERO_14_Tutorial":59863,"TB_BaconShop_HERO_15":57562,"TB_BaconShop_HERO_15_SKIN_A":57562,"TB_BaconShop_HERO_15_SKIN_B":57562,"TB_BaconShop_HERO_15_SKIN_C":57562,"TB_BaconShop_HERO_15_SKIN_D":57562,"TB_BaconShop_HERO_15_SKIN_E":57562,"TB_BaconShop_HERO_15_SKIN_F4":57562,"TB_BaconShop_HERO_15_SKIN_G":57562,"TB_BaconShop_HERO_16":59891,"TB_BaconShop_HERO_16_SKIN_A":59891,"TB_BaconShop_HERO_16_SKIN_B":59891,"TB_BaconShop_HERO_16_SKIN_C4":59891,"TB_BaconShop_HERO_16_SKIN_D":59891,"TB_BaconShop_HERO_16_SKIN_E":59891,"TB_BaconShop_HERO_16_SKIN_F":59891,"TB_BaconShop_HERO_16_SKIN_G":59891,"TB_BaconShop_HERO_16_SKIN_H":59891,"TB_BaconShop_HERO_16_SKIN_I":59891,"TB_BaconShop_HERO_16_SKIN_J":59891,"TB_BaconShop_HERO_16_SKIN_K":59891,"TB_BaconShop_HERO_17":57949,"TB_BaconShop_HERO_17_SKIN_A":57949,"TB_BaconShop_HERO_17_SKIN_B":57949,"TB_BaconShop_HERO_17_SKIN_C":57949,"TB_BaconShop_HERO_17_SKIN_D":57949,"TB_BaconShop_HERO_17_SKIN_E":57949,"TB_BaconShop_HERO_17_SKIN_F":57949,"TB_BaconShop_HERO_17_SKIN_G":57949,"TB_BaconShop_HERO_18":62243,"TB_BaconShop_HERO_18_SKIN_A":62243,"TB_BaconShop_HERO_18_SKIN_B":62243,"TB_BaconShop_HERO_18_SKIN_C2":62243,"TB_BaconShop_HERO_18_SKIN_D":62243,"TB_BaconShop_HERO_18_SKIN_E":62243,"TB_BaconShop_HERO_19":57957,"TB_BaconShop_HERO_201_SKIN_D":71464,"TB_BaconShop_HERO_201_SKIN_F":71464,"TB_BaconShop_HERO_201_SKIN_G":71464,"TB_BaconShop_HERO_21":58022,"TB_BaconShop_HERO_21_SKIN_A":58022,"TB_BaconShop_HERO_21_SKIN_B2":58022,"TB_BaconShop_HERO_21_SKIN_C":58022,"TB_BaconShop_HERO_21_SKIN_D":58022,"TB_BaconShop_HERO_22":58040,"TB_BaconShop_HERO_22_SKIN_A":58040,"TB_BaconShop_HERO_22_SKIN_B":58040,"TB_BaconShop_HERO_22_SKIN_C":58040,"TB_BaconShop_HERO_22_SKIN_D":58040,"TB_BaconShop_HERO_22_SKIN_E":58040,"TB_BaconShop_HERO_22_SKIN_F":58040,"TB_BaconShop_HERO_22_SKIN_G":58040,"TB_BaconShop_HERO_22_Tutorial":58040,"TB_BaconShop_HERO_23":58028,"TB_BaconShop_HERO_23_SKIN_A":58028,"TB_BaconShop_HERO_23_SKIN_B":58028,"TB_BaconShop_HERO_23_SKIN_C":58028,"TB_BaconShop_HERO_23_SKIN_D":58028,"TB_BaconShop_HERO_23_SKIN_E":58028,"TB_BaconShop_HERO_23_SKIN_F":58028,"TB_BaconShop_HERO_23_SKIN_G":58028,"TB_BaconShop_HERO_25":60285,"TB_BaconShop_HERO_25_SKIN_A":60285,"TB_BaconShop_HERO_25_SKIN_B":60285,"TB_BaconShop_HERO_25_SKIN_C4":60285,"TB_BaconShop_HERO_25_SKIN_D":60285,"TB_BaconShop_HERO_25_SKIN_E":60285,"TB_BaconShop_HERO_25_SKIN_F":60285,"TB_BaconShop_HERO_27":57945,"TB_BaconShop_HERO_27_SKIN_A":57945,"TB_BaconShop_HERO_27_SKIN_B":57945,"TB_BaconShop_HERO_27_SKIN_C":57945,"TB_BaconShop_HERO_27_SKIN_D":57945,"TB_BaconShop_HERO_27_SKIN_E":57945,"TB_BaconShop_HERO_27_SKIN_F":57945,"TB_BaconShop_HERO_27_Tutorial":57945,"TB_BaconShop_HERO_28":58537,"TB_BaconShop_HERO_28_SKIN_A":58537,"TB_BaconShop_HERO_28_SKIN_B":58537,"TB_BaconShop_HERO_28_SKIN_C4":58537,"TB_BaconShop_HERO_28_SKIN_D":58537,"TB_BaconShop_HERO_28_SKIN_E":58537,"TB_BaconShop_HERO_28_SKIN_F":58537,"TB_BaconShop_HERO_28_SKIN_L":58537,"TB_BaconShop_HERO_29":66246,"TB_BaconShop_HERO_29_SKIN_A":66246,"TB_BaconShop_HERO_29_SKIN_B":66246,"TB_BaconShop_HERO_29_SKIN_C":66246,"TB_BaconShop_HERO_29_SKIN_D":66246,"TB_BaconShop_HERO_29_SKIN_E":66246,"TB_BaconShop_HERO_29_SKIN_F":66246,"TB_BaconShop_HERO_30":59862,"TB_BaconShop_HERO_30_Tutorial":59862,"TB_BaconShop_HERO_31":57561,"TB_BaconShop_HERO_33":59201,"TB_BaconShop_HERO_33_SKIN_A":59201,"TB_BaconShop_HERO_33_SKIN_B":59201,"TB_BaconShop_HERO_33_SKIN_D":59201,"TB_BaconShop_HERO_33_SKIN_E":59201,"TB_BaconShop_HERO_33_SKIN_F":59201,"TB_BaconShop_HERO_33_SKIN_G":59201,"TB_BaconShop_HERO_34":59399,"TB_BaconShop_HERO_34_SKIN_A":59399,"TB_BaconShop_HERO_34_SKIN_B":59399,"TB_BaconShop_HERO_34_SKIN_C":59399,"TB_BaconShop_HERO_34_SKIN_D":59399,"TB_BaconShop_HERO_34_SKIN_E":59399,"TB_BaconShop_HERO_34_SKIN_F":59399,"TB_BaconShop_HERO_35":122958,"TB_BaconShop_HERO_35_SKIN_A":122958,"TB_BaconShop_HERO_35_SKIN_B":122958,"TB_BaconShop_HERO_35_SKIN_C":122958,"TB_BaconShop_HERO_35_SKIN_D":122958,"TB_BaconShop_HERO_35_SKIN_E":122958,"TB_BaconShop_HERO_35_Tutorial":122958,"TB_BaconShop_HERO_36":59860,"TB_BaconShop_HERO_36_SKIN_A":59860,"TB_BaconShop_HERO_36_SKIN_B":59860,"TB_BaconShop_HERO_36_SKIN_B1":59860,"TB_BaconShop_HERO_36_SKIN_C2":59860,"TB_BaconShop_HERO_36_SKIN_E":59860,"TB_BaconShop_HERO_36_SKIN_F":59860,"TB_BaconShop_HERO_36_SKIN_G":59860,"TB_BaconShop_HERO_36_SKIN_H":59860,"TB_BaconShop_HERO_37":59808,"TB_BaconShop_HERO_37_SKIN_A":59808,"TB_BaconShop_HERO_37_SKIN_B":59808,"TB_BaconShop_HERO_37_SKIN_C":59808,"TB_BaconShop_HERO_37_SKIN_D":59808,"TB_BaconShop_HERO_37_SKIN_E":59808,"TB_BaconShop_HERO_37_Tutorial":59808,"TB_BaconShop_HERO_38":59815,"TB_BaconShop_HERO_38_SKIN_A":59815,"TB_BaconShop_HERO_38_SKIN_B":59815,"TB_BaconShop_HERO_38_SKIN_C":59815,"TB_BaconShop_HERO_38_SKIN_D":59815,"TB_BaconShop_HERO_38_SKIN_E":59815,"TB_BaconShop_HERO_38_SKIN_F":59815,"TB_BaconShop_HERO_39":59832,"TB_BaconShop_HERO_39_SKIN_A":59832,"TB_BaconShop_HERO_39_SKIN_B":59832,"TB_BaconShop_HERO_39_SKIN_C":59832,"TB_BaconShop_HERO_39_SKIN_D":59832,"TB_BaconShop_HERO_39_SKIN_E":59832,"TB_BaconShop_HERO_39_SKIN_F":59832,"TB_BaconShop_HERO_40":60450,"TB_BaconShop_HERO_40_SKIN_A":60450,"TB_BaconShop_HERO_40_SKIN_B":60450,"TB_BaconShop_HERO_40_SKIN_C":60450,"TB_BaconShop_HERO_40_SKIN_D":60450,"TB_BaconShop_HERO_40_SKIN_E2":60450,"TB_BaconShop_HERO_40_SKIN_F":60450,"TB_BaconShop_HERO_41":60216,"TB_BaconShop_HERO_41_SKIN_A":60216,"TB_BaconShop_HERO_41_SKIN_B":60216,"TB_BaconShop_HERO_41_SKIN_C":60216,"TB_BaconShop_HERO_41_SKIN_D":60216,"TB_BaconShop_HERO_41_SKIN_E":60216,"TB_BaconShop_HERO_41_SKIN_F":60216,"TB_BaconShop_HERO_42":60217,"TB_BaconShop_HERO_42_SKIN_A":60217,"TB_BaconShop_HERO_42_SKIN_B":60217,"TB_BaconShop_HERO_42_SKIN_C":60217,"TB_BaconShop_HERO_42_SKIN_D":60217,"TB_BaconShop_HERO_42_SKIN_E":60217,"TB_BaconShop_HERO_43":60218,"TB_BaconShop_HERO_43_SKIN_A":60218,"TB_BaconShop_HERO_43_SKIN_B":60218,"TB_BaconShop_HERO_43_SKIN_C":60218,"TB_BaconShop_HERO_43_SKIN_D":60218,"TB_BaconShop_HERO_43_SKIN_E2":60218,"TB_BaconShop_HERO_43_SKIN_F":60218,"TB_BaconShop_HERO_43_SKIN_G":60218,"TB_BaconShop_HERO_43_SKIN_H":60218,"TB_BaconShop_HERO_43_SKIN_N":60218,"TB_BaconShop_HERO_44_SKIN_A":89294,"TB_BaconShop_HERO_44_SKIN_B":89294,"TB_BaconShop_HERO_44_SKIN_C":89294,"TB_BaconShop_HERO_44_SKIN_D":89294,"TB_BaconShop_HERO_44_SKIN_E":89294,"TB_BaconShop_HERO_44_SKIN_F":89294,"TB_BaconShop_HERO_45":60381,"TB_BaconShop_HERO_45_SKIN_A":60381,"TB_BaconShop_HERO_45_SKIN_B":60381,"TB_BaconShop_HERO_45_SKIN_C":60381,"TB_BaconShop_HERO_45_SKIN_D":60381,"TB_BaconShop_HERO_45_SKIN_E":60381,"TB_BaconShop_HERO_45_SKIN_F":60381,"TB_BaconShop_HERO_45_SKIN_G":60381,"TB_BaconShop_HERO_47":60376,"TB_BaconShop_HERO_49":60405,"TB_BaconShop_HERO_49_SKIN_A":60405,"TB_BaconShop_HERO_49_SKIN_B":60405,"TB_BaconShop_HERO_49_SKIN_C":60405,"TB_BaconShop_HERO_49_SKIN_D":60405,"TB_BaconShop_HERO_49_SKIN_E":60405,"TB_BaconShop_HERO_49_SKIN_F":60405,"TB_BaconShop_HERO_50":63162,"TB_BaconShop_HERO_50_SKIN_A":63162,"TB_BaconShop_HERO_50_SKIN_B":63162,"TB_BaconShop_HERO_50_SKIN_C":63162,"TB_BaconShop_HERO_50_SKIN_D":63162,"TB_BaconShop_HERO_50_SKIN_D4":63162,"TB_BaconShop_HERO_50_SKIN_E":63162,"TB_BaconShop_HERO_50_SKIN_F":63162,"TB_BaconShop_HERO_50_SKIN_G":63162,"TB_BaconShop_HERO_50_SKIN_H":63162,"TB_BaconShop_HERO_52":61406,"TB_BaconShop_HERO_52_SKIN_A":61406,"TB_BaconShop_HERO_52_SKIN_B2":61406,"TB_BaconShop_HERO_52_SKIN_C":61406,"TB_BaconShop_HERO_52_SKIN_D":61406,"TB_BaconShop_HERO_52_SKIN_E":61406,"TB_BaconShop_HERO_52_SKIN_F":61406,"TB_BaconShop_HERO_52_SKIN_H":61406,"TB_BaconShop_HERO_53":61408,"TB_BaconShop_HERO_53_SKIN_A":61408,"TB_BaconShop_HERO_53_SKIN_B":61408,"TB_BaconShop_HERO_53_SKIN_C":61408,"TB_BaconShop_HERO_53_SKIN_D":61408,"TB_BaconShop_HERO_53_SKIN_E":61408,"TB_BaconShop_HERO_53_SKIN_F":61408,"TB_BaconShop_HERO_55":60448,"TB_BaconShop_HERO_55_SKIN_A":60448,"TB_BaconShop_HERO_55_SKIN_B":60448,"TB_BaconShop_HERO_55_SKIN_C":60448,"TB_BaconShop_HERO_55_SKIN_D":60448,"TB_BaconShop_HERO_55_SKIN_E":60448,"TB_BaconShop_HERO_56":61517,"TB_BaconShop_HERO_56_SKIN_A":61517,"TB_BaconShop_HERO_56_SKIN_B":61517,"TB_BaconShop_HERO_56_SKIN_C":61517,"TB_BaconShop_HERO_56_SKIN_D":61517,"TB_BaconShop_HERO_56_SKIN_E":61517,"TB_BaconShop_HERO_56_SKIN_F":61517,"TB_BaconShop_HERO_57":61491,"TB_BaconShop_HERO_57_SKIN_A":61491,"TB_BaconShop_HERO_57_SKIN_B":61491,"TB_BaconShop_HERO_57_SKIN_C4":61491,"TB_BaconShop_HERO_57_SKIN_D":61491,"TB_BaconShop_HERO_57_SKIN_E":61491,"TB_BaconShop_HERO_57_SKIN_L":61491,"TB_BaconShop_HERO_58":60378,"TB_BaconShop_HERO_58_SKIN_A":60378,"TB_BaconShop_HERO_58_SKIN_B":60378,"TB_BaconShop_HERO_58_SKIN_C4":60378,"TB_BaconShop_HERO_58_SKIN_D":60378,"TB_BaconShop_HERO_58_SKIN_E":60378,"TB_BaconShop_HERO_59":61915,"TB_BaconShop_HERO_59_SKIN_A":61915,"TB_BaconShop_HERO_59_SKIN_B":61915,"TB_BaconShop_HERO_59_SKIN_C":61915,"TB_BaconShop_HERO_59_SKIN_D":61915,"TB_BaconShop_HERO_59_SKIN_E":61915,"TB_BaconShop_HERO_59_SKIN_F2":61915,"TB_BaconShop_HERO_59_SKIN_F2t":62035,"TB_BaconShop_HERO_59_SKIN_G":61915,"TB_BaconShop_HERO_59_SKIN_Gt":62035,"TB_BaconShop_HERO_59t":62035,"TB_BaconShop_HERO_59t_SKIN_A":62035,"TB_BaconShop_HERO_59t_SKIN_B":62035,"TB_BaconShop_HERO_59t_SKIN_Ct":62035,"TB_BaconShop_HERO_59t_SKIN_D":62035,"TB_BaconShop_HERO_59t_SKIN_E":62035,"TB_BaconShop_HERO_60":61917,"TB_BaconShop_HERO_60_SKIN_A":61917,"TB_BaconShop_HERO_60_SKIN_B":61917,"TB_BaconShop_HERO_60_SKIN_C2":61917,"TB_BaconShop_HERO_60_SKIN_D":61917,"TB_BaconShop_HERO_60_SKIN_E":61917,"TB_BaconShop_HERO_60_SKIN_F":61917,"TB_BaconShop_HERO_61":61918,"TB_BaconShop_HERO_62":61919,"TB_BaconShop_HERO_62_SKIN_A":61919,"TB_BaconShop_HERO_62_SKIN_B":61919,"TB_BaconShop_HERO_62_SKIN_C":61919,"TB_BaconShop_HERO_62_SKIN_D":61919,"TB_BaconShop_HERO_62_SKIN_E":61919,"TB_BaconShop_HERO_62_SKIN_F":61919,"TB_BaconShop_HERO_62_SKIN_G":61919,"TB_BaconShop_HERO_64":62250,"TB_BaconShop_HERO_64_SKIN_A":62250,"TB_BaconShop_HERO_64_SKIN_B":62250,"TB_BaconShop_HERO_64_SKIN_C4":62250,"TB_BaconShop_HERO_64_SKIN_D":62250,"TB_BaconShop_HERO_64_SKIN_E":62250,"TB_BaconShop_HERO_64_SKIN_F":62250,"TB_BaconShop_HERO_67":62267,"TB_BaconShop_HERO_67_SKIN_A":62267,"TB_BaconShop_HERO_67_SKIN_B":62267,"TB_BaconShop_HERO_67_SKIN_C":62267,"TB_BaconShop_HERO_67_SKIN_D":62267,"TB_BaconShop_HERO_67_SKIN_E":62267,"TB_BaconShop_HERO_67_SKIN_F":62267,"TB_BaconShop_HERO_67_SKIN_G":62267,"TB_BaconShop_HERO_68":62269,"TB_BaconShop_HERO_68_SKIN_A":62269,"TB_BaconShop_HERO_68_SKIN_B":62269,"TB_BaconShop_HERO_68_SKIN_C":62269,"TB_BaconShop_HERO_68_SKIN_D":62269,"TB_BaconShop_HERO_70":63320,"TB_BaconShop_HERO_70_SKIN_A":63320,"TB_BaconShop_HERO_70_SKIN_B":63320,"TB_BaconShop_HERO_70_SKIN_C":63320,"TB_BaconShop_HERO_70_SKIN_D3":63320,"TB_BaconShop_HERO_70_SKIN_E4":63320,"TB_BaconShop_HERO_70_SKIN_F":63320,"TB_BaconShop_HERO_70_SKIN_G":63320,"TB_BaconShop_HERO_70_SKIN_H":63320,"TB_BaconShop_HERO_70_SKIN_I":63320,"TB_BaconShop_HERO_70_SKIN_J":63320,"TB_BaconShop_HERO_70_SKIN_K":63320,"TB_BaconShop_HERO_702":122959,"TB_BaconShop_HERO_702_SKIN_A":122959,"TB_BaconShop_HERO_702_SKIN_B":122959,"TB_BaconShop_HERO_702_SKIN_C":122959,"TB_BaconShop_HERO_702_SKIN_D":122959,"TB_BaconShop_HERO_702_SKIN_E":122959,"TB_BaconShop_HERO_71":63607,"TB_BaconShop_HERO_71_SKIN_A":63607,"TB_BaconShop_HERO_71_SKIN_B":63607,"TB_BaconShop_HERO_71_SKIN_C":63607,"TB_BaconShop_HERO_71_SKIN_D4":63607,"TB_BaconShop_HERO_71_SKIN_E":63607,"TB_BaconShop_HERO_71_SKIN_F":63607,"TB_BaconShop_HERO_71_SKIN_G":63607,"TB_BaconShop_HERO_71_SKIN_H":63607,"TB_BaconShop_HERO_71_SKIN_I":63607,"TB_BaconShop_HERO_72":63600,"TB_BaconShop_HERO_72_SKIN_A":63600,"TB_BaconShop_HERO_72_SKIN_B":63600,"TB_BaconShop_HERO_72_SKIN_C":63600,"TB_BaconShop_HERO_72_SKIN_D":63600,"TB_BaconShop_HERO_74":63605,"TB_BaconShop_HERO_74_SKIN_A":63605,"TB_BaconShop_HERO_74_SKIN_B":63605,"TB_BaconShop_HERO_74_SKIN_C":63605,"TB_BaconShop_HERO_74_SKIN_D":63605,"TB_BaconShop_HERO_74_SKIN_D1":63605,"TB_BaconShop_HERO_74_SKIN_F":63605,"TB_BaconShop_HERO_74_SKIN_G":63605,"TB_BaconShop_HERO_74_SKIN_H":63605,"TB_BaconShop_HERO_75":122960,"TB_BaconShop_HERO_75_SKIN_A":122960,"TB_BaconShop_HERO_75_SKIN_B2":122960,"TB_BaconShop_HERO_75_SKIN_C":122960,"TB_BaconShop_HERO_75_SKIN_D":122960,"TB_BaconShop_HERO_75_SKIN_E":122960,"TB_BaconShop_HERO_75_SKIN_F":122960,"TB_BaconShop_HERO_75_SKIN_G":122960,"TB_BaconShop_HERO_75_SKIN_H":122960,"TB_BaconShop_HERO_75_SKIN_I":122960,"TB_BaconShop_HERO_75_SKIN_J":122960,"TB_BaconShop_HERO_76":64402,"TB_BaconShop_HERO_76_SKIN_A":64402,"TB_BaconShop_HERO_76_SKIN_B":64402,"TB_BaconShop_HERO_76_SKIN_C":64402,"TB_BaconShop_HERO_76_SKIN_D":64402,"TB_BaconShop_HERO_76_SKIN_E":64402,"TB_BaconShop_HERO_78":64476,"TB_BaconShop_HERO_78_SKIN_A":64476,"TB_BaconShop_HERO_78_SKIN_B":64476,"TB_BaconShop_HERO_78_SKIN_C":64476,"TB_BaconShop_HERO_78_SKIN_D":64476,"TB_BaconShop_HERO_78_SKIN_E":64476,"TB_BaconShop_HERO_78_SKIN_F":64476,"TB_BaconShop_HERO_90":64481,"TB_BaconShop_HERO_90_SKIN_A":64481,"TB_BaconShop_HERO_90_SKIN_B":64481,"TB_BaconShop_HERO_90_SKIN_C":64481,"TB_BaconShop_HERO_90_SKIN_D":64481,"TB_BaconShop_HERO_90_SKIN_E":64481,"TB_BaconShop_HERO_90_SKIN_F":64481,"TB_BaconShop_HERO_90_SKIN_G":64481,"TB_BaconShop_HERO_91":64486,"TB_BaconShop_HERO_91_SKIN_A":64486,"TB_BaconShop_HERO_91_SKIN_B":64486,"TB_BaconShop_HERO_91_SKIN_C":64486,"TB_BaconShop_HERO_91_SKIN_D":64486,"TB_BaconShop_HERO_91_SKIN_E":64486,"TB_BaconShop_HERO_91_SKIN_F":64486,"TB_BaconShop_HERO_91_SKIN_G":64486,"TB_BaconShop_HERO_92":66197,"TB_BaconShop_HERO_92_SKIN_A":66197,"TB_BaconShop_HERO_92_SKIN_B":66197,"TB_BaconShop_HERO_92_SKIN_C":66197,"TB_BaconShop_HERO_92_SKIN_D":66197,"TB_BaconShop_HERO_93":66484,"TB_BaconShop_HERO_93_SKIN_A":66484,"TB_BaconShop_HERO_93_SKIN_B":66484,"TB_BaconShop_HERO_93_SKIN_C":66484,"TB_BaconShop_HERO_93_SKIN_D":66484,"TB_BaconShop_HERO_93_SKIN_E":66484,"TB_BaconShop_HERO_94":67357,"TB_BaconShop_HERO_94_SKIN_A":67357,"TB_BaconShop_HERO_94_SKIN_B":67357,"TB_BaconShop_HERO_94_SKIN_C":67357,"TB_BaconShop_HERO_94_SKIN_D":67357,"TB_BaconShop_HERO_94_SKIN_E":67357,"TB_BaconShop_HERO_94_SKIN_F":67357,"TB_BaconShop_HERO_95":67554,"TB_BaconShop_HERO_95_SKIN_A":67554,"TB_BaconShop_HERO_95_SKIN_B":67554,"TB_BaconShop_HERO_95_SKIN_C":67554,"TB_BaconShop_HERO_95_SKIN_D":67554,"TB_BaconShop_HERO_95_SKIN_E":67554,"TB_BaconShop_HERO_95_SKIN_F":67554});
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : null;
const active = player => !player.managed && (player.membership ?? 'active') === 'active'
  && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
const phaseOrder = { hero_selection: 0, recruit: 1, combat: 2, complete: 3 };
const at = fact => Date.parse(fact.payload.observedAt);
const stage = fact => Number.isSafeInteger(fact.payload.gameRound) && fact.payload.gameRound >= 0
  && fact.payload.gameRound <= 100 && Object.hasOwn(phaseOrder, fact.payload.phase)
  ? fact.payload.gameRound * 4 + phaseOrder[fact.payload.phase] : -1;

// hero_power: Finley-style hero power discovers; quest_reward: quest reward
// discovers; quest: a quest choice (Denathrius), shown with its progress.
export const FORMAL_SELECTION_CATEGORIES = Object.freeze(['hero_selection', 'trinket', 'dark_gift_discover', 'hero_power', 'quest_reward', 'quest']);
/** Catalog card type, or null when the card is not in the shared catalog. */
export const catalogCardType = cardId => faces[cardId]?.type ?? null;
/** A shared catalog card by CardID or dbfId, of the given type when one is named; null when the catalog lacks it. */
export function catalogCard(id, type = null) {
  const cardId = Number.isSafeInteger(id) ? byDbf.get(id)?.cardId : safeId(id), face = cardId ? faces[cardId] : null;
  if (!face || type && face.type !== type) return null;
  return { cardId, name: face.name, text: face.text || '', imageId: safeId(face.imageId) };
}

const count = (value, maximum) => Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
// A quest's target, progress and reward as the companion read them. The card
// text prints the target as 0; the observed target replaces it.
function questDetail(value) {
  if (!object(value)) return null;
  const total = count(value.total, 10000), progress = count(value.progress, 10000);
  const rewardId = safeId(value.rewardCardId) && faces[value.rewardCardId] ? value.rewardCardId
    : byDbf.get(value.rewardDbId)?.cardId ?? null;
  const reward = rewardId ? faces[rewardId] : null;
  return { progress, total: total > 0 ? total : null, completed: value.completed === true,
    reward: reward ? { cardId: rewardId, name: reward.name, text: reward.text || '', imageId: safeId(reward.imageId) } : null };
}
const questText = (text, quest) => quest?.total ? text.replace(/(?<!\d)0(?!\d)/, String(quest.total)) : text;

function card(raw, category) {
  const cardId = safeId(object(raw) ? raw.cardId : raw);
  if (!cardId) return null;
  const face = faces[cardId];
  if (face && (category === 'hero_selection' && face.type !== 'HERO'
      || category === 'trinket' && face.type !== 'BATTLEGROUND_TRINKET'
      || category === 'hero_power' && face.type !== 'HERO_POWER')) return null;
  const power = byDbf.get(heroPowers[cardId]);
  const effects = [...new Set([...(Array.isArray(raw?.darkGifts) ? raw.darkGifts : []),
    ...(Array.isArray(raw?.effects) ? raw.effects.filter(effect => effect?.kind === 'dark_gift').map(effect => effect.cardId) : [])])]
    .filter(id => safeId(id) && /^BG36_MidGameEffect_/.test(id) && faces[id]).slice(0, 32)
    .map(id => ({ cardId: id, name: faces[id].name, text: faces[id].text || '' }));
  const quest = category === 'quest' ? questDetail(raw?.quest) : null;
  return { cardId, ...(Number.isSafeInteger(raw?.entityId) && raw.entityId > 0 ? { entityId: raw.entityId } : {}),
    ...(category === 'hero_selection' && typeof raw?.heroSelectionLocked === 'boolean' ? { locked: raw.heroSelectionLocked } : {}),
    name: face?.name || `待识别${category === 'hero_selection' ? '英雄' : '卡牌'} ${cardId}`, imageId: safeId(face?.imageId),
    text: questText(face?.text || '', quest), ...(quest ? { quest } : {}), effects, powers: category === 'hero_selection' && power?.type === 'HERO_POWER'
      ? [{ cardId: power.cardId, name: power.name, text: power.text || '', imageId: safeId(power.imageId) }] : [] };
}

function cards(value, counts, category) {
  if (!Array.isArray(value) || !counts.includes(value.length)) return null;
  const result = value.map(raw => card(raw, category));
  return result.every(Boolean) && new Set(result.map(card => card.entityId || card.cardId)).size === result.length ? result : null;
}

function currentSelections(stream, sharedStage, timestamp) {
  // A current recruit/combat fact closes selection even if an old offer has a
  // larger sequence or arrives after it. Same-stage replays use observation time.
  const selections = new Map();
  for (const fact of stream.journal) {
    const event = fact.payload, data = event.data;
    if (['coverage_gap', 'session_interrupted'].includes(fact.kind)) { selections.clear(); continue; }
    const category = data.category, current = selections.get(category);
    if (!['selection_snapshot', 'selection_picked'].includes(fact.kind)
        || !FORMAL_SELECTION_CATEGORIES.includes(category)
        || category === 'hero_selection' && (event.gameRound !== 0 || event.phase !== 'hero_selection')
        || category !== 'hero_selection' && !(category === 'hero_power' && event.gameRound === 0 && event.phase === 'hero_selection')
          && (!Number.isSafeInteger(event.gameRound) || event.gameRound < 1 || event.gameRound > 100
            || event.phase !== 'recruit' && !(category === 'quest' && event.phase === 'combat'))
        || data.playerId !== stream.projection.localGamePlayerId || data.quality === 'coverage_gap'
        || !Number.isFinite(at(fact)) || at(fact) > timestamp + 5000 || current && at(fact) < current.at) continue;
    const offered = cards(data.candidates, category === 'hero_selection' ? [2, 4] : [1, 2, 3, 4, 5, 6, 7, 8], category);
    const choiceId = Number.isSafeInteger(data.choiceId) && data.choiceId >= 0 ? data.choiceId : null;
    if (data.choiceId != null && choiceId === null) continue;
    // A chosen quest's pick is republished with its progress in later rounds.
    const sameChoice = current && current.choiceId === choiceId && (current.gameRound === event.gameRound || category === 'quest');
    const gameRound = sameChoice ? current.gameRound : event.gameRound;
    const candidates = offered || (sameChoice ? current.candidates : null);
    const selected = fact.kind === 'selection_picked' ? cards(data.selected, [1], category) : null;
    // A later snapshot of the same choice cannot unconfirm a selected hero.
    if (sameChoice && current.status === 'selected' && fact.kind === 'selection_snapshot') continue;
    if (fact.kind === 'selection_snapshot' && !offered || fact.kind === 'selection_picked' && !selected) continue;
    // A disclosed entity can transform while being picked (for example a dark
    // gift minion becoming golden). The explicit chosen packet proves that
    // entity's new card, while the original offer must remain unchanged.
    if (selected && candidates && !candidates.some(card => card.cardId === selected[0].cardId
        || card.entityId && card.entityId === selected[0].entityId)) continue;
    selections.set(category, { choiceId, category, gameRound,
      selectionKey: createHash('sha256').update(JSON.stringify([stream.projection.roomId, stream.projection.roundNumber,
        stream.projection.ownerPlayerId, stream.projection.boundSessionId, stream.gameUuid, category, gameRound, choiceId])).digest('hex'),
      candidates: candidates || [], selected: selected || [], status: selected ? 'selected' : 'offered', at: at(fact) });
  }
  // Confirmed choices retain their actual candidates across a phase boundary so
  // the browser can finish its minimum presentation. Unpicked offers never do.
  // A chosen quest and its progress stay for the rest of the game.
  const currentStage = Math.max(sharedStage, ...stream.journal.map(stage));
  return [...selections.values()].filter(selection => selection.status === 'selected'
    ? selection.category === 'quest' || timestamp - selection.at <= 30000 && currentStage <= (selection.category === 'hero_selection' ? 7 : selection.gameRound * 4 + 3)
    : timestamp - selection.at <= 90000 && currentStage <= selection.gameRound * 4 + (selection.category === 'hero_selection' ? 0 : 1));
}

// Lock status is three-state evidence. Missing status cannot contradict an
// explicit value from another capture of the exact same choice/card/entity.
function mergeSelectionLocks(latest) {
  const withoutLock = ({ locked: _, ...value }) => value;
  const values = new Set(latest.map(({ at: _, selectionKey: __, ...selection }) => JSON.stringify({ ...selection,
    candidates: selection.candidates.map(withoutLock), selected: selection.selected.map(withoutLock) })));
  if (values.size !== 1) return null;
  const { at: _, ...selection } = latest[0];
  for (const field of ['candidates', 'selected']) {
    const cards = [];
    for (const [index, card] of selection[field].entries()) {
      // Equality above includes cardId/entityId, order and the entire public
      // card model. Evidence can never be transferred to a different card.
      const locks = new Set(latest.map(value => value[field][index].locked).filter(value => typeof value === 'boolean'));
      if (locks.size > 1) return null;
      cards.push({ ...withoutLock(card), ...(locks.size ? { locked: [...locks][0] } : {}) });
    }
    selection[field] = cards;
  }
  return selection;
}

/** Read-only, viewer-scoped selection data. The caller must derive viewer from
 * an authenticated room session and scope projections to the current room/game.
 * UUID-less ownObservations additionally require viewer.authenticated === true;
 * pass only the authority's fresh ownRosterObservations, never a request body.
 */
export function projectFormalSelectionPreviews(room, projections = [], { viewer = {}, ownObservations = [], now = Date.now } = {}) {
  const result = { roomId: room?.id ?? null, roundNumber: room?.meta?.gameNumber ?? null, players: [] };
  if (!room || !['pregame', 'playing'].includes(room.meta?.phase) || !Array.isArray(room.roster.players)) return result;
  const players = room.roster.players.filter(active), ids = new Set(players.map(player => player.id));
  if (viewer.isJudge !== true && !ids.has(viewer.playerId)) return result;
  const instant = typeof now === 'function' ? now() : now, timestamp = typeof instant === 'string' ? Date.parse(instant) : instant;
  if (!Number.isFinite(timestamp)) return result;
  const scoped = projection => projection?.roomId === room.id && projection?.roundNumber === room.meta?.gameNumber;
  // Shared captures require the game UUID pinned by the formal authority. A
  // UUID-less capture cannot enter this route merely because the IDs coincide.
  const expectedUuid = room.current?.records?.observations?.scope?.gameUuid;
  const shared = expectedUuid ? formalPlayerEvidenceStreams(room,
    projections.filter(projection => scoped(projection) && projection.gameUuid === expectedUuid), { allowObservationGaps: true }) : [];
  const sharedStage = Math.max(-1, ...shared.flatMap(stream => stream.journal.map(stage)));
  const streams = shared.filter(stream => viewer.isJudge === true || stream.projection.ownerPlayerId === viewer.playerId);
  if (viewer.authenticated === true && (viewer.isJudge === true || ids.has(viewer.playerId))) {
    for (const projection of ownObservations) {
      if (!scoped(projection) || projection.gameUuid || !ids.has(projection.ownerPlayerId)
          || viewer.isJudge !== true && projection.ownerPlayerId !== viewer.playerId
          || Object.keys(projection.bindings ?? {}).length !== 1) continue;
      for (const stream of formalPlayerEvidenceStreams(room, [projection], { allowObservationGaps: true, expectedGameUuid: null }))
        if (!stream.gameUuid) streams.push(stream);
    }
  }
  for (const player of players) {
    const selections = streams.filter(stream => stream.projection.ownerPlayerId === player.id)
      .flatMap(stream => currentSelections(stream, sharedStage, timestamp));
    for (const category of FORMAL_SELECTION_CATEGORIES) {
      const valuesForCategory = selections.filter(selection => selection.category === category);
      if (!valuesForCategory.length) continue;
      const latestAt = Math.max(...valuesForCategory.map(selection => selection.at));
      const latest = valuesForCategory.filter(selection => selection.at === latestAt);
      // A fresh parser run may have the same semantic choice but a different
      // opaque key; compare the content, never order independent captures.
      const selection = mergeSelectionLocks(latest);
      if (!selection) continue;
      result.players.push({ playerId: player.id, displayName: player.name, ...selection });
    }
  }
  return result;
}

export function projectFormalHeroSelection(room, projections = [], options = {}) {
  const result = projectFormalSelectionPreviews(room, projections, options);
  return { ...result, players: result.players.filter(player => player.category === 'hero_selection') };
}
