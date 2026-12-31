# AntIdle

3D 蟻巢原型（PoC-1）。在一塊土壤裡挖隧道，把蟻后放進巢室，約 50 隻工蟻會用本地規則自己找地上的食物、搬回巢，並留下會擴散、會蒸發的食物費洛蒙。路徑不是腳本寫死的。

這是靜態前端，沒有後端。模擬跑在 Web Worker 裡，固定時間步、可重現的種子亂數，不碰 DOM。畫面用 Three.js，螞蟻和費洛蒙是 instanced mesh，土壤表面是 marching cubes。挖掘預設是跟在身後的第三人稱，準心打到的那一格才會被挖開。

線上舊站（合併前不會被這份 PR 改掉）：https://awesomejerry.github.io/antidle/

## 現在做得到

- 預設是挖掘者視角。第三人稱跟在身後。第一次點畫面只會鎖定滑鼠，不會順便挖土。準心對準的那一格土壤才會被挖掉（有距離限制）；人在地底且平視時，會優先挖腳邊同一層的牆，方便走出通道。挖開時會有土屑。`WASD` 移動，滑鼠轉向（方向鍵也可以轉），空白鍵跳躍，按住空白鍵或往牆上走可以爬出豎井，頭頂被擋住時會往旁邊挪開再繼續爬，`R` 回到地表，按住左鍵挖掘。`V` 切換第一人稱。
- 開局有提示：往下挖、放蟻后、切到觀察。蟻群開始後，第四步提示可以塗氣味。提示框在工具列上方，不會蓋住按鈕。蟻后放好後會離開放置模式，不會一直跳出「已經在巢裡」。
- 觀察視角按 `P` 或「塗氣味」，按住左鍵拖曳，可在地表和看得到的隧道地板塗食物氣味。氣味寫進工蟻正在用的同一張費洛蒙格子，會擴散、會蒸發；蟻群不跟著走，筆畫就會淡掉。存量有上限，塗一條通往遠處食物的路幾乎會用完，之後慢慢補回。畫面上看得到存量。
- `Tab` 或「觀察」切到軌道相機。右鍵旋轉、滾輪縮放。剖面（`C`）用裁切平面看巢內，可改 X / Y / Z。剖面上的空洞只畫外框，巢室裡的蟻后和工蟻看得到。這個視角只負責看，不會挖掘。
- 在挖掘者視角把準心放在有地板的地底格子上，按 `2` 或「放置蟻后」再左鍵。蟻群從這裡開始。觀察視角的左鍵不會放蟻后，避免跟點選工蟻搞混。
- 地表有兩處食物。近處的紅漿果，蟻群自己就找得到。遠處的紫漿果比較遠，開局幾分鐘內通常不會自己找到；從巢口塗一條氣味過去，工蟻會比較快走上去。工蟻在隧道和地表行走，找到食物後搬回蟻后附近，沿路留下氣味。其他工蟻會跟著變濃的氣味走。氣味是一條柔和的亮帶，不會把螞蟻洗成淡影。工蟻是有胸、腹、觸角和六足的幾丁質模型，走路時腳會交替擺動；搬食物時大顎前會銜著一小顆漿果。蟻后比較大，腹部會輕輕起伏。重新整理後挖掘者會站在地表，不會掉進蟻后那一格。
- 畫面上的「送回巢穴」會加上每一次成功送回。
- 在觀察視角點一隻螞蟻跟著牠（嗅覺視覺會把費洛蒙加強），卡片寫出牠正在做什麼、為什麼。`Esc` 回到觀察，`Tab` 回到挖掘。
- 速度 1× / 4×（`F` 切換）。4× 只是同一套固定步進跑得比較密，不是另一套規則。
- 挖過的土和蟻后位置會存在 `localStorage` 的 `antidle_v1`（帶 `version: 1`）。舊遊戲的 `antidle_save` 不會被讀寫。重新整理後巢穴還在，但螞蟻、氣味和送回計數會重來。
- 介面預設繁體中文，可切英文。

## 現在做不到

離線進度、升級、孵化、兵蟻、其他費洛蒙、季節、研究加成、成就、音效。食物只會累積，還沒有消耗。

## 本地執行

需要 Node.js 20 以上。

```bash
npm install
npm test
npm run dev
```

開發伺服器的位址是 http://localhost:5173/antidle/ （`base` 設成 `/antidle/`，之後若掛到 GitHub Pages 專案站才對得上）。

建置：

```bash
npm run build
npm run preview
```

預覽位址同樣帶 `/antidle/`。這份 PR 沒有 Pages workflow，也不會改 live site 的發布來源。

## 舊版

上一版純網頁放置遊戲在 [`legacy/`](legacy/README.md)。那裡的存檔鍵是 `antidle_save`。

## English

AntIdle PoC-1 is a static 3D nest. Dig tunnels, place one queen in a chamber with a floor, and about 50 workers look for the single food marker on the surface. They carry it back and lay one food pheromone, which diffuses and evaporates. Trails are not scripted paths.

The simulation is a fixed-tick Web Worker with a seeded RNG and no DOM access. Rendering is Three.js: instanced chitin workers with a walking gait, a larger queen, food morsels, pheromone, and marching-cubes soil. Digging is a third-person character (V switches to first person): the first click only locks the pointer, WASD moves, the mouse looks, arrow keys also look, Space jumps, holding Space or walking into a shaft wall climbs, an overhang nudges the digger aside so the climb can continue, R returns to the surface, and holding the left button breaks soil within reach. Looking level underground prefers the wall cell at foot height so a tunnel stays walkable, and a dig throws a short burst of dirt. A short guide covers the first minute: dig down, place the queen, switch to overview, then paint scent once the colony is running. The guide sits above the toolbar. In overview, P or Paint scent lets you drag a food trail onto the surface or a visible tunnel floor. The stroke uses the same pheromone grid the workers follow, and it evaporates if the colony does not reinforce it. The scent tank is small: one trail to the far food nearly empties it, then it refills. The near red food is found on its own. The far purple food usually is not, unless a painted trail leads workers there. After the queen is placed, placement mode ends. Tab switches to the orbit camera, where right-drag orbits, the scroll wheel zooms, and C toggles a clipping-plane cross-section whose openings are outline marks, so the queen and workers stay visible. That view does not dig. Place the queen from the digger by aiming at a dug floor cell. In the orbit view, click an ant for smell-vision and a short “what / why” card. Escape returns to the orbit view; Tab returns to digging. Speed is 1× or 4×. Reloading keeps the nest and puts the digger back on the surface, not inside the queen.

Save key is `antidle_v1` (version field, dug voxels, queen, seed). Reloading keeps the nest and restarts the ants. The legacy game’s `antidle_save` is left alone.

```bash
npm install
npm test
npm run dev
# http://localhost:5173/antidle/
```

Not in this build: offline progress, castes, brood, upgrades, other pheromones, audio. Returned food is only counted; it is not spent yet.
