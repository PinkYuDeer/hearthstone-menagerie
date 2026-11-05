# Hearthstone Battlegrounds visual asset provenance

The PNGs and fonts in this directory cache the sources listed below. The SHA-256 values at the end were calculated from local assets on 2026-10-16. Local caching avoids depending on third-party asset hosts while the page renders.

Hearthstone artwork and game visuals remain the property of Blizzard Entertainment and their respective rights holders. Firestone and Hearthstone Deck Tracker are the upstream distributors/reference implementations identified here. This notice records provenance; it does not grant additional rights to the artwork.

## Pregame default portrait

`default-battlegrounds-portrait.png` is the native brown Battlegrounds temporary
hero portrait, cached without modification from
https://hearthstone.wiki.gg/images/Battlegrounds_hero_temp.png?ae2d0a
([file page](https://hearthstone.wiki.gg/wiki/File:Battlegrounds_hero_temp.png)).
The transparent PNG is 170×194 pixels, 44,850 bytes; SHA-256
`6a2c089f866a4980dc3a1a1d877bc6915d142db48cf560c6a271952636ccc639`.
It identifies waiting seats before a match and contains no observed game data.

## Collector preview update (2026-10-19)

Only the isolated `live-dev` collector preview uses these changes. Hand cards
now load finished localized HSJSON PNGs from
`https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/{cardId}.png`.
Premium identities use their own CardID followed by `_triple` (for example
`BG35_814_G_triple`, not `BG35_814_triple`). The pinned DBF relationships also
resolve old `TB_BaconUps_*` IDs and an explicitly golden normal identity.
Non-Battlegrounds identities use `/v1/render/latest/zhCN/512x/`. These images
already contain names, descriptions, tribes, tiers and decorative frames;
the UI does not recreate those parts. Printed stats remain base values;
the separately labeled current stats are observed live values.

Board cards use the native ordinary frame and the dedicated premium play
Actor's `native-idle-frame-gold-actual.png`, with its matching original portrait
mask, stat gems and elite dragon. The final user choice retains the original
premium mesh without the experimental inner-wall thinning. The source-derived
orthographic bake preserves geometry and UVs; game-camera perspective and
dynamic reflections are not reproduced pixel for pixel.

`native-tier-1.png` through `native-tier-7.png` contain each complete flag,
using the original `Lv1`…`Lv7` prefab groups, original transforms and UVs.
There is no CSS star grid or separately composited race strip. Reproduction,
bundle and output hashes, matrices and runtime selection evidence:
`outputs/keyword-assets-research/card-frame-audit-2026-10-19/native-tier-flags-registration.json`,
`export_native_tier_flags.py` and `native-tier-flags-evidence.md`.

## Previously exported client frame layers

The active ordinary base frame, ordinary dragon, taunt shields and ordinary attack/health backplates are orthographic bakes of the installed client's actual mesh triangles and texture UVs. The renderer samples the original texture with bilinear filtering and 2× supersampling. It does not reproduce the game's camera perspective, lighting or specular highlights.

The active premium base is now `native-idle-frame-gold-actual.png`, baked from the independently selected `Card_Play_Ally_Premium` Actor: 1,353 vertices, two submeshes and its matching original premium atlas. Its inner hole is removed by original depth, retaining the foreground lower leaves. The previously used HDT premium PNG and the ordinary-mesh gold bake are historical references, not the active frame. Native premium attack and health backplates are separate layers again.

Both active dragons use native ordinary/premium meshes and their matching atlas UVs, `native-idle-elite-normal.png` and `native-idle-elite-gold.png`. The premium mesh has 570 vertices. The ordinary and premium full hand Actors have separate card shells, masks, nameplates and tribe plates. Padded 840×1160 hand layers preserve the dragon and top rim, with the original 744×1040 coordinates shifted by (+48,+100). Single and multiple tribe plates are independent original objects. Export hashes, source-bundle hashes, bounds and text anchors are in `outputs/keyword-assets-research/card-frame-audit-2026-10-19/ready/registration.json`.

All in-play layers use origin `(320,505)` and 360 pixels per native unit. Base/dragon/stats layers have an 800×900 transparent canvas; the full taunt canvas is 800×1000 to retain the pointed bottom. The visible ordinary frame occupies `(53,136)`–`(600,858)`; its portrait occupies `(98,172)`–`(573,811)`. Premium uses its separate native portrait mask. Attack and health centers are registered from the original GemObjects. Taunt uses the settled scale decoded from the prefab's PlayMaker state. These layers are placed at `(100,0)` in the shared 1000×1100 keyword canvas. No tint is fabricated for golden stat backplates; their matching original geometry and textures are used.

Sources, original bundle/path IDs, reproducible baking scripts and limitations are in `outputs/keyword-assets-research/original-client-effects.md` and `client-effects/baked/` metadata. The older Firestone/HDT frame PNGs remain reference assets; keyword marker canvases continue using the documented HDT sources.

## Dark Gift particles and wording

The installed client's `Card_Play_Ally_DarkGift` / `fx_motes` prefab uses the
actual `GenFX_MotesE_2x2` atlas. A follow-up inspection of the installed Unity
enum corrected the emitter: ShapeModule type 10 means a filled Circle, while
Mesh is type 6. The non-null edge-mesh reference is inactive. The runtime now
uses the native radius .8, thickness 1, shape scale .89/.85 and source transform,
with four particles per second and the original lifetime/velocity curves.
It does not fit a rectangular hand perimeter to the board. The source's filled
disk and upward motion distribute motes across the portrait interior.
Evidence, assembly/prefab hashes and attachment resolution are preserved in
`outputs/keyword-assets-research/darkgift-followup-2026-10-19/`.
Web RNG, analytic radial integration and the orthographic camera remain
approximations rather than a pixel-identical Unity capture.

One particle image is mounted per affected minion, regardless of gift count.
Visible names and descriptions are generated offline from the versioned
Chinese card definitions by `tools/battle-collector/update-web-dark-gifts.mjs`;
events carry only currently observed gift CardIDs. Multiple enchantments from
the same source do not multiply the gift. Separate observed sources can retain
the same CardID multiple times. A presence bit without resolved identity is
shown without inventing a gift name or count. Website wording is not evidence
that a gift is currently attached or available in the live game.

Historical pre-correction fallback hashes:

```text
181cd917defde1bcf75cff7e12359811a376cb13af561f5182f3d89f9ace45ef  client-dark-gift.png
1296024b90d45d9697a99a082c7f127e52d9be63c1316abde424eefde492419e  client-dark-gift.webp
```

## Live roster hero frame, health and armor (2026-10-28)

The tournament live roster draws each player's hero like the in-game hero:
art inside the arched frame, health on a blood drop and armor on a shield.
The images were downloaded from the same Firestone static host (same commit reference as below):

- `hero-frame.png` ← `https://static.zerotoheroes.com/hearthstone/asset/coliseum/images/hero/hero_frame.png` (242×275). This is Coliseum's `hero-frame.component.ts`.
The shield and drop use HDT's higher-resolution 100×100 originals. They are cropped to their opaque bounds (alpha > 24) so the CSS boxes register exactly.

- `hero-armor.png` ← `https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/armor.png`
  - HDT master `51000834bbba42e90f877d23387fb88c43fca9ae`.
  - Original sha256 `60ce422c…5d16dc`, cropped to (14,10)–(88,96), giving 74×86.
- `hero-health.png` ← the same directory's `health.png`.
  - Original sha256 `ff2e8c25…dcf3`, cropped to (16,0)–(85,100), giving 69×100.
- They replace the first, lower-resolution Coliseum `armor.png` (32×39) and Firestone `health.png` (78×75).

SHA-256 values:

```text
f1c5c94391fb3d45ea6b2d6bde7b1454ff7bb9f45a585191883f3d3294641e88  hero-frame.png
1ec9703870bd6dd5305a5e70db4507329f1444a40f19c31972d75d29a9c74b88  hero-armor.png
1876401a5799506bdf73c814b4ae09b64a3131dcd68c9fa73c59567ab872c843  hero-health.png
```

Roster choices other than heroes use the finished HSJSON hand-card PNGs described in the collector preview update above. Trinket and hero-power tooltips use the same PNGs.

The animal label uses `native-hand-race-plate.png` (344×74, sha256 `877e8304…be0c16d`). It is the same hand-card tribe plate as `native-hand-race-banner-cropped.png`, cropped to x 84–428 so that the thin side rails are removed.

Hero offers use Blizzard's Battlegrounds hero-selection renders: an arched frame with each hero's default armor. These come from the public card library at `https://hearthstone.blizzard.com/en-us/api/cards?gameMode=battlegrounds&bgCardType=hero`.

- `tools/battle-collector/update-web-bg-hero-renders.mjs` pins each `battlegrounds.image.zh_CN` CDN URL and the armor value per CardID, joining on our catalog's DBF IDs.
- The result is written to `dist/data/battlegrounds-hero-renders.json`. The page hotlinks those images.
- A hero without a pinned render falls back to the arched roster frame.

Dark Gift offers carry the client's `EDRFX_DarkGift_Discover_Motes` particles, drawn by the existing native renderer (see "Dark Gift particles and wording" below).

- On hand cards, the measured 1–99% spread of the motes on the renderer's 300×330 canvas (x 37–215, y 57–239) is stretched onto the card face plus 5%. The card face is (20,65)–(469,693) of the 512×776 render.
- The stretch is non-uniform (about 1.37× vertically), so that the oval disc covers the tall card.

The hover panel under a Dark Gift card uses `enchantment-banner.png` (147×256, sha256 `50e84ed3…e29c9e`). It is the blue banner the game draws beneath a card's enchantments, downloaded from `https://static.zerotoheroes.com/hearthstone/asset/coliseum/images/enchantments/enchantment-banner.png` (Coliseum's `card-enchantments.component.scss`).

## Hero selection frames for skins (2026-10-29)

Blizzard's card library renders only base heroes (`battlegrounds-hero-renders.json`).
Skins are composed in their rarity's selection frame. The rare, epic and legendary
frames were cropped by the project owner from the 410×470 skin portraits on
https://wiki.ifindhs.com/index.php?title=酒馆战棋/英雄皮肤. The page bakes in
an inner shadow measured from the official renders: inside the opening, black
with alpha 0.77·(1−d/12.5)^1.4, where d is the distance to the edge. Each
`hero-select-mask-*` is the opening dilated by 3 px.

Registered against the official render frame, the rare frame matches at ×1.0575
and offset (12, −59.5). In those coordinates, HSJSON's 512px art is placed at
(27.9, 60) and is 357.4 px square, the same crop as the official renders.
Generation scripts and the three source crops are kept outside the repository
in `zoo-work/tooling/hero-select-frame/`.

## Live roster battle record and bubbles (2026-10-29)

The project owner supplied in-game client textures: the leaderboard parchment
panel, the damage starburst, the speech bubble and an icon atlas (color sprites
on black beside gray masks on white). `roster-record-parchment` stitches the
panel's plain top to its bottom edge. The tribe bar, both dividers and the
battle band are separated from the parchment by projecting each pixel onto
the line from the parchment just above and below to the overlay color. Atlas
icons (swords, skull, triple, flame) take their alpha from the matching gray
mask, aligned by correlation. Scripts: `zoo-work/tooling/roster-record/`.

## Firestone / Coliseum images

The following names use this exact URL prefix:

`https://static.zerotoheroes.com/hearthstone/asset/coliseum/images/`

- `keyword-lifesteal.png` ← `effects/icon_lifesteal.png`
- `minion-divine-shield.png` ← `overlays/minion_divine_shield.png`
- `minion-frame-golden.png` ← `onboard_minion_frame_premium.png?v=2`
- `minion-frame-taunt-golden.png` ← `onboard_minion_taunt_premium.png`
- `minion-frame-taunt.png` ← `onboard_minion_taunt.png`
- `minion-frame.png` ← `onboard_minion_frame.png?v=2`
- `minion-reborn.png` ← `overlays/minion_reborn.png`
- `minion-stealth.png` ← `overlays/minion_stealth.png`
- `minion-windfury.png` ← `overlays/minion_windfury.png`

Reference source: [Zero-to-Heroes/firestone, commit 0a30f066eb77a417637d95cec86444456f607ba1](https://github.com/Zero-to-Heroes/firestone/tree/0a30f066eb77a417637d95cec86444456f607ba1).

Paths under `libs/replay/coliseum/src/lib/components/game/board/`:

- `board-card-frame.component.ts` and `.scss`: normal/premium frame URL selection; taunt is drawn before the base frame. Relative to the minion container, base frame uses width 150%, height 119%, top -5%; taunt uses width 168%, height 132%, top -11%. Both are centered.
- `card-on-board-overlays.component.ts` and `.scss`: tag-to-overlay mapping and PNG URLs. Divine shield and windfury use width 195%, left -47%, top -19%, automatic height; stealth uses width 127%, left -14%, top 8%, height 91%. Overlay insertion order is divine shield, reborn, frozen, stealth, elusive, windfury, with other conditional overlays around them.
- `power-indicator.component.ts` and `.scss`: deathrattle/lifesteal icon URLs; icon width 40%, left 29%, bottom 1%.
- `card-on-board.component.ts` and `.scss`: art, frame and stats are followed by the power indicator and effect overlays. The reference minion container has a 148% height-to-width ratio.

The [original Coliseum repository](https://github.com/Zero-to-Heroes/coliseum/tree/master/src/assets/images) also contains the named frame, indicator and shield/windfury/stealth PNGs.

The previous `keyword-deathrattle.png` came from this Firestone prefix plus `effects/icon_deathrattle.png` (100×100). It has been replaced by HDT's original 300×350 canvas below so that its skull retains the original position relative to the minion frame.

## HDT Legendary dragon frames and keyword canvases

Normal and golden Legendary dragon overlays were downloaded from:

- `minion-legendary.png` ← `https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/legendary.png`
- `minion-legendary-golden.png` ← `https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/legendary_premium.png`

Both are transparent 300×350 original canvases. They layer the normal or golden dragon above the corresponding minion base frame.

The replacement `keyword-deathrattle.png` was downloaded from:

https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/deathrattle.png

This is HDT's transparent 300×350 original canvas, including the skull at its original bottom-center position.

`keyword-rally.png` was downloaded from:

https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/rally.png

`keyword-poisonous.png` and `keyword-venomous.png` are distinct original images, downloaded from:

https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/poisonous.png

https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Minion/venomous.png

Reference source: [HearthSim/Hearthstone-Deck-Tracker, commit 555499e632ee5027032c94068a86819b6c94b087](https://github.com/HearthSim/Hearthstone-Deck-Tracker/tree/555499e632ee5027032c94068a86819b6c94b087).

- `Hearthstone Deck Tracker/App.xaml` maps the `Rally`, `Poisonous` and `Venomous` image resources to their corresponding `Resources/Minion/*.png` files.
- `Hearthstone Deck Tracker/Controls/BattlegroundsMinion.xaml.cs` sets `HasRally = entity.HasTag(GameTag.BACON_RALLY)`, `HasPoisonous = entity.HasTag(GameTag.POISONOUS)` and `HasVenomous = entity.HasTag(GameTag.VENOMOUS)`.
- `Hearthstone Deck Tracker/Controls/BattlegroundsMinion.xaml` draws each of these indicators with the same canvas position and dimensions as its minion border and deathrattle image: left -24, top -36, width 300, height 350, on a 256×256 canvas.
- All three are transparent 300×350 PNGs with indicators at the bottom center. Nontransparent bounding boxes are Rally (110, 253)–(185, 300), Poisonous (129, 241)–(177, 308), and Venomous (133, 240)–(167, 308). Poisonous uses a round flask; Venomous uses a narrow flask. The original image canvases are retained.
- Deathrattle, Poisonous, Venomous and Rally share the original 300×350 canvas placement over the minion frame. Their indicators overlap in the same bottom-center region above the frame ornament; they are not resized into a row of parallel badges.
- The preview's current highest-to-lowest order is Venomous, Poisonous, Deathrattle, Rally, Windfury, Divine Shield, other effects, Stealth. Deathrattle scales to 80% around the painted skull center (149,279); Rally scales to 120% around its horn center (147.5,276.5). Both retain the original transparent canvas registration; the two poison indicators retain their original size.

## Numeric font

`numerals-chunkfive.otf` was downloaded from:

https://raw.githubusercontent.com/HearthSim/Hearthstone-Deck-Tracker/master/Hearthstone%20Deck%20Tracker/Resources/Chunkfive.otf

[HDT's HearthstoneTextBlock.xaml](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/555499e632ee5027032c94068a86819b6c94b087/Hearthstone%20Deck%20Tracker/Controls/HearthstoneTextBlock.xaml) maps its numeric text to `Resources/#Chunkfive`. `BattlegroundsMinion.xaml` uses that control for attack and health with white fill, black outline and FontSize 45 on the 256×256 canvas.

The active attack/health font is now `numerals-client-zhcn.ttf`, a 3,424-byte numeric subset of the installed Chinese client's `GLEI00M_t_Outline` font. The actor's `m_attackTextMesh` / `m_healthTextMesh` reference `Belwe_Outline`; `UberText.SetFont` resolves that name through the font table and locale manifest to `essential_base_zhcn-content-0.unity3d` for zhCN. The extracted source TTF is 5,664,616 bytes, SHA-256 `b540fd60e6f44d3263c971861ebfec2b79788b20b94b2c753431b4480108e3e5`. Subsetting excludes unused CJK glyphs and removes legacy hint/device/vertical tables rejected by Chromium's font sanitizer, while preserving the actual glyph outlines and advances. The subset includes digits, signs, punctuation, infinity and numeric suffix letters. The page uses the face's normal 400 weight with font synthesis disabled, avoiding browser-generated faux bold. Arbitrary locally installed fonts cannot override it. Chunkfive remains a reference asset, rather than the active game-number font.

The client also contains a separate `BelweNumbers` font, but the observed board actor does not reference it. The official Hearthstone website supplies Belwe Bold through its published base UI stylesheet; that was also investigated rather than assumed to be the board font. The preview uses the verified zhCN actor font subset. The actor enables a pure black outline of 2.5 at font size 65, with white fill and shadow disabled. For readability at the smaller web display size, the page uses a lighter 0.055em black CSS stroke, painted behind the white fill, with no shadow. Extraction metadata, runtime resolution and numeric contour comparisons are in `outputs/keyword-assets-research/client-effects/`.

## Static and animation findings

The active path uses a shared WebGL2 renderer with native meshes, textures, material values, recovered shader math and decoded animation curves for Stealth, Windfury, Reborn, ordinary Divine Shield, empowered Shield and Dark Gift. Windfury uses two independent ribbons and original 2.6/3.0 second Hermite curves with native Clamp texture sampling; the user-selected faster Mega-Windfury uses a separate Repeat texture, without changing the ordinary effect. Reborn uses its 7s streamed material channels. The user confirmed that the cyan oval/crack reference is Reborn on 2026-10-19. Empowered Shield retains the source Toreth full/first-crack/second-crack shaders and original warm color; the default Actor→spell→prefab chain was checked. The Reborn reference does not change shield tag mapping.

One lazy 300×330 shared context renders only visible cards at at most 24fps; hidden pages/cards and reduced-motion preferences stop the clock. Native fallback PNG/WebP images remain available if WebGL or a texture fails. Multiplicative Stealth composites the actual portrait/frame/dragon, while attack/health gems and numbers stay in the foreground DOM. Stealth source alpha is clamped before blending: its native material can exceed alpha 1, which otherwise gives the portrait a negative blend weight in RGBA16F and creates an inverted-image artifact. Coverage restricts its non-emissive cloud at transparent boundaries. RGBA16F intermediate blending is used when available, RGBA8 otherwise. This remains an offline shader port: camera/lighting/HDR tone mapping, premium reflections and particle RNG remain fidelity limits.

The original shader audit is in `outputs/keyword-assets-research/shader-audit-2026-10-19/`; follow-up runtime/GPU evidence is in `outputs/keyword-assets-research/card-frame-audit-2026-10-19/`. Reborn now includes the 17 previously missing shard meshes and their seven-second transform/material curves. Its inner shard faces use a final 20% opacity per the requested web presentation; crack intensity is retained. The final requested order is frame, Stealth, Reborn, other keywords, then foreground stat gems/numbers. Separate normal/premium projection calibrations align each effect oval to its frame; these are web adaptations, not a recovered native camera. Original art is served through a fixed-ID same-origin, bounded memory cache so background pixels are readable by the shader; no companion event fields or raw-log uploads were added.

The installed client investigation exported the prefabs, meshes, materials, textures and clips. Empowered Shield uses capacity tag 194 and damage tag 3859, with distinct full, first-crack and second-crack assets; consumed shields disappear. The earlier eight optimized 250×275 WebP fallbacks total 3,467,852 bytes and are cached for a day. Their frames, transparency, RIFF structure and loop durations were validated. Hidden/offscreen/reduced-motion fallback cards switch to static PNGs. Their historical source mapping and limitations remain recorded in `outputs/keyword-assets-research/native-audit-2026-10-19/web-optimized/manifest.json` and `asset-audit-final.json`.

## Fixed dragon-frame identities

`dist/js/battlegrounds-card-visuals.js` is generated from the verified full HearthstoneJSON build 254477 source (SHA-256 `7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838`) using `type = MINION` and `elite = true`. The game's ELITE flag controls the dragon decoration; Battlegrounds Brann, Titus and Moira have this flag even where rarity is omitted. Both ordinary and premium CardIDs are recorded explicitly. The website selects the appropriate cached dragon texture from this local ID list; no rarity fields or dragon flags are added to companion events. See `tools/battle-collector/update-web-card-visuals.mjs` for the reproducible generator and source-hash check.

## SHA-256

```text
1fc2fb4dffb98a9d8d9255776680ada270d41ef7697658ce1d4a744f51bb5f1c  client-frame-golden.png
1a8fc68df507185991160530d643e0dc0007388d8a44f85a66bbd01c4aad848e  client-portrait-mask-golden.png
50677a71a3aab70e237271b46c04f2b9ccada2317abe9909956d83c9a0d268b1  client-frame.png
9b74033ca1e1ad1d0ef5c1f6d6f44f24478c68175f719efd9f5b7cbd32d9b717  client-legendary.png
785e33d313633a9080e82d4575ecab555fc44ba77b7922b6d537aa88eddceb21  client-portrait-mask.png
2171c16f091f79dbeab69a44281e05bc56650cd1066c75d1e6a1bc8e90db8db1  client-stats-golden.png
2171c16f091f79dbeab69a44281e05bc56650cd1066c75d1e6a1bc8e90db8db1  client-stats.png
42eaaac5cf7bd36302c9623091297836c0d8f18925a579f19035288c504450fc  client-taunt-golden.png
59599a2b0a926d1d3786c797dd2781a00c76de138f8ddb299fbd7cdde0d7d647  client-taunt.png
0eb9c46fb3daf82037a1ff55fd0bd087870fd794f15b9becd5dfb920ee9a48fe  keyword-deathrattle.png
3de1d87ff35712fcf7d58d600bf205bcf0819ab963878a6fb0ff4d2793035ad0  keyword-lifesteal.png
7bea84ee502a1b139455239fee77653656c8f5a111cf5bd210d61d0a0dad27b9  keyword-poisonous.png
8bcabf1d96b75953841003d051207544a5b01533fe291b27c23f039b11f4d76a  keyword-rally.png
5e95de88ff9026951ba57e5bb392e045070a5dc03361d433f530b6e970c069d6  keyword-venomous.png
7dc3a030ba57ea4cacf6a5e799e0140c3b9cc813794c6a88be6de4251ea4207a  minion-divine-shield.png
0feb42eaf6238feb2852c5bd89caa12dda965fe2e428513f7d1ac48da41ac7d9  minion-frame-golden.png
4ca26d8dde8f9fafda9b0fb5650e5406ec0dc3c177d5b8095680eb2fd0448d65  minion-frame-taunt-golden.png
2001ba85d38b074633657a7aba201b8ae3d8fb4f95abeb8e824b651b1e113be3  minion-frame-taunt.png
6d4ed7e93f70ec6077af71ad041164522c1eb8206520409769c0fd0b57e6b455  minion-frame.png
eb823f0ef907a1f656134706ae82ce02c2ca2ef6e67928e1d9aa17cd6caeb225  minion-legendary-golden.png
fc98e537ec116e0b8352df24bee4672389389c061fb409f680aafdccf6144953  minion-legendary.png
8762ef790202f0e249d74e85c7bb790e1e648401b02c9129c23b175b079c53e9  minion-reborn.png
8bb3583fee76fc767b961ec20c31da5f4f82adb15bd484e680219a07d345d900  minion-stealth.png
fde107e117f3494eea7b1c11c0e5f4fdd6484522c31e9b57f879352df0fb99e7  minion-windfury.png
7d4ee123537b55fecd1b55c6d931e16136fb4b8710a065cc092a57cc9da3df98  numerals-chunkfive.otf
ba8eebdafb18c1a33312cd5600813536358e22090b553c88a4ab61b793165477  numerals-client-zhcn.ttf
ad2d385241cc77821bda350ec768b485c186efdb703583efa0002f37ba1a1d3f  hero-select-frame-epic.webp
d91e129416c7a057ed645c63c68cee7f89e56b5704f08287282368675cecc4ac  hero-select-frame-legendary.webp
c61c5d65795059054813383fac9aae9f70249d4a7abf87ca8423036fda72c453  hero-select-frame-rare.webp
effbdbbd38b1270ebe6a336201bb727caa668f21dd78f27fb12d3d81f284e760  hero-select-mask-epic.png
f52352f5b1d6e78696da995d8985d71fd36ebf1c3ac8c1dd01383484aa624734  hero-select-mask-legendary.png
3bcf6fbd160998115fb989c8fa15ad235886857a7b76e64bf8e6046007dade86  hero-select-mask-rare.png
141c2ad5556f752376662fdc79a679a0ea44c7b251ec7f839b6fa24c04bb8c83  roster-bubble.webp
41ddce58321b33201e094a22ed32c8e40737d21cda5d7329c50e2313c327dfc0  roster-record-battle-band.webp
bb39f93b8f70ce9e3d8ff9caf824b1f2636ca565905ea0eadc8a923834076400  roster-record-burst.webp
73270b267a97b18d8ea84f82ee20c340dce36cc8e42e4ad2b20cecf14591199d  roster-record-divider-plus.webp
e393271e9ed549e2a55d786491bd9373439019fab1d75030ff8d50c54f00a23f  roster-record-divider.webp
6fff135f668d5cc135364bfeb9d8c7f7011a4928af4fb0af4eab050d4e87f340  roster-record-flame.webp
55e1867adcce78c9cd34ab3e2048a10e80f6e59296efd53f968181d50328f8e8  roster-record-parchment.webp
ce634bd8f9c6552e661806883465844822448cd11d7ffffad459e4d79ab6e8c4  roster-record-skull.webp
ff27142030b150c4d7368c7498b01c961344a7b607d0bc69c7b3faa1002e1124  roster-record-swords.webp
18d6e5ca6bb6171d288adbb5257fabbab1a4923b7ef20e8ea6a5934b0ed84518  roster-record-tribe-bar.webp
7e1e0796a17e707eb92d51ed2868b94b2837f8966b0e506410a86240f6e9a31c  roster-record-triple.webp
```
