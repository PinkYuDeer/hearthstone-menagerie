import type { ComponentChildren } from 'preact';
import { Mechanisms } from '../shared/interactions';

/* The fixed rule text of the home page and the manual. Lists that grow with the catalog are passed in. */
const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 28 → 二十八, for the headline counts. */
export function chineseCount(value: number) {
  if (value < 10) return digits[value] ?? String(value);
  if (value >= 100) return String(value);
  const tens = Math.floor(value / 10);
  return (tens > 1 ? digits[tens] : '') + '十' + (value % 10 ? digits[value % 10] : '');
}

export function Overview({ count, tutorial }: { count: number; tutorial: string }) {
  return <>
    <section id="overview" class="section overview-section" aria-labelledby="overview-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">01 / THE ZOO</p><h2 id="overview-title">八人同场，动物技能决定打法。</h2></div>
        <p class="section-aside">一场融合选角、技能与积分的趣味对战<br />先认识这场比赛，再开始教程</p>
      </div>
      <div class="overview-grid">
        <article class="overview-lead">
          <p class="overview-kicker">动物园大乱斗</p>
          <h3>每个人都有一只动物，<br />每一局都可能翻盘。</h3>
          <p>八名选手入座后，首局随机动物；后续按积分选禁。对战中完成技能、记录出局，局后结算积分，几局累计决出胜者。</p>
        </article>
        <ol class="overview-pillars">
          <li><b>08</b><div><strong>八名选手</strong><span>同场对战</span></div></li>
          <li><b>{count}</b><div><strong>{chineseCount(count)}种动物</strong><span>每个技能都能改变打法</span></div></li>
          <li><b>∞</b><div><strong>多局积分</strong><span>逐局累积分数决出胜者</span></div></li>
        </ol>
      </div>
      <div class="draft-guide-banner">
        <div><p class="eyebrow dark">第一次参加？</p><h3>先跟着选手教程走一遍</h3><p>从入座到结算，边看边操作。</p></div>
        <a class="primary-button" href="/arena?demo=player">
          {'开始选手教程 '}
          <span data-tutorial-version="player">{tutorial}</span>
          {' '}
          <span class="button-arrow" aria-hidden="true">↗</span>
        </a>
      </div>
    </section>
  </>;
}

export function GodRole() {
  return <>
    <section id="god-role" class="section god-guide" aria-labelledby="god-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">02 / THE SYMBIOSIS</p><h2 id="god-title">上帝，也有自己的战局。</h2></div>
        <p class="section-aside">独创第九人 · 局外积分制<br />裁判专属 · 共生</p>
      </div>
      <article class="god-guide-card">
        <div class="god-guide-identity">
          <span class="god-guide-emblem" aria-hidden="true">✦</span>
          <span class="god-guide-tag">独创第九人</span>
          <h3>上帝</h3>
          <p>「共生」</p>
          <strong>局外共享积分，<br />加入最终总榜。</strong>
          <a href="/arena">进入对战 ↗</a>
        </div>
        <div class="god-guide-rules">
          <ol>
            <li><span>01</span><div><h3>共生帮助落后玩家</h3><p>上帝与累计积分落后的选手共生，借用技能改变战局。</p></div></li>
            <li><span>02</span><div><h3>借用一项动物能力</h3><p>共生者承接技能效果，上帝独立记录。</p></div></li>
            <li><span>03</span><div><h3>第九人局外计分</h3><p>共生者的本局基础分、技能分与裁判修正，合并为上帝积分，参与总榜与冠军评定。</p></div></li>
          </ol>
          <p class="god-guide-note">八名选手照常 BAN、选角和对战；绑定时点、技能限制与首局生效规则见补充规则与资料。</p>
        </div>
      </article>
    </section>
  </>;
}

export function Draft() {
  return <>
    <section id="draft" class="section draft-section" aria-labelledby="draft-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">03 / THE FLOW</p><h2 id="draft-title">游戏规则</h2></div>
        <p class="section-aside">从入座到结算<br />一眼看懂每一局</p>
      </div>
      <ol class="round-path" aria-label="一局比赛流程">
        <li><b>01</b><span>入座</span></li>
        <li aria-hidden="true">→</li>
        <li><b>02</b><span>首局随机</span></li>
        <li aria-hidden="true">→</li>
        <li><b>03</b><span>赛前准备</span></li>
        <li aria-hidden="true">→</li>
        <li><b>04</b><span>开始游戏</span></li>
        <li aria-hidden="true">→</li>
        <li><b>05</b><span>局后技能</span></li>
        <li aria-hidden="true">→</li>
        <li><b>06</b><span>结算</span></li>
        <li aria-hidden="true">→</li>
        <li><b>07</b><span>下一局</span></li>
      </ol>
      <div class="draft-grid">
        <article class="draft-panel">
          <div class="panel-label"><span>首局</span><strong>入座后直接随机</strong></div>
          <ol class="steps">
            <li><span class="step-no">01</span><div><h3>8 人入座</h3><p>选手选座，裁判确认名单。</p></div></li>
            <li><span class="step-no">02</span><div><h3>随机序号与动物</h3><p>首局不禁用，随机揭晓。</p></div></li>
            <li><span class="step-no">03</span><div><h3>赛前准备，确认开局</h3><p>按角色提示完成申报，裁判确认后开始游戏。</p></div></li>
          </ol>
        </article>
        <article class="draft-panel">
          <div class="panel-label"><span>每局</span><strong>操作、结算，再进入下一局</strong></div>
          <ol class="steps">
            <li><span class="step-no">01</span><div><h3>游戏进行</h3><p>按提示操作，记录出局顺序。</p></div></li>
            <li><span class="step-no">02</span><div><h3>局后技能</h3><p>需要发动的技能在这里登记。</p></div></li>
            <li><span class="step-no">03</span><div><h3>积分结算</h3><p>核对积分，进入下一局或结束比赛。</p></div></li>
          </ol>
        </article>
      </div>
      <aside class="principle">
        <span class="principle-icon" aria-hidden="true">→</span>
        <div><h3>第二局起：先选禁，再选剩余动物</h3><p>第 8、7、6 名依次选禁，其余五人选择剩余动物。</p></div>
        <span class="principle-tag">后续局</span>
      </aside>
      <aside class="principle">
        <span class="principle-icon" aria-hidden="true">!</span>
        <div><h3>每局结束：局后技能 → 积分结算</h3><p>裁判确认完赛后处理局后技能，核对积分，再进入下一局或结束比赛。</p></div>
        <span class="principle-tag">比赛节奏</span>
      </aside>
      <p class="balance-note">具体技能和计分规则可在下方图鉴中查看；第一次参加建议先完成选手教程。</p>
    </section>
  </>;
}

export function Roster({ count, children }: { count: number; children: ComponentChildren }) {
  return <>
    <section id="roster" class="section roster-section" aria-labelledby="roster-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">04 / THE COLLECTION</p><h2 id="roster-title">你的身份，你的打法。</h2></div>
        <p class="section-aside">{count} 位角色 · 全部技能<br />悬停翻面看技能，点击进入完整图鉴<br />点击动物查看作者与历史</p>
      </div>
      {children}
    </section>
  </>;
}

export function Timing({ children }: { children: ComponentChildren }) {
  return <>
    <section id="timing" class="section timing-section" aria-labelledby="timing-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">05 / WHEN TO ACT</p><h2 id="timing-title">在正确的时机，出手。</h2></div>
        <p class="section-aside">赛前、局中、局后分阶段处理<br />主动申报由裁判确认 · 被动自动生效</p>
      </div>
      {children}
      <p class="rule-notice">
        {'角色规则已整合 v26.10.7 版手册与已确认赛事口径；v26.11.7 新增百灵鸟「吟唱」、犀牛「铁皮铁甲」、考拉「沉睡」、蜣螂「酒馆清道夫」、电鳗「麻痹」、变色龙「伪装」，'
          + '调整苍鹰「鹰眼」与狗「苟活加分」。最近三个版本（v26.10.12–v26.11.7）的变动角色带标签并置于图鉴前列，更早角色按'
          + '编号排序；其余现场边界由裁判确认。'}
      </p>
      <p class="rule-notice">
        截图证据既可由选手回复，也可由本房间裁判代传观战截图。裁判上传时须勾选对应选手：有目标技能对应实际目标，无目标技能对应申请人。明确归属的代传截图可满足所需证据；未勾选对应选手的图片仅作为普通回复，仍需裁判核对后确认。
      </p>
    </section>
  </>;
}

export function Supplements({ interactions, credits, photos }: {
  interactions: ComponentChildren;
  credits: ComponentChildren;
  photos: number;
}) {
  return <>
    <section id="supplements" class="section supplementary-section" aria-labelledby="supplements-title">
      <div class="section-heading">
        <div><p class="eyebrow dark">06 / RULES & REFERENCES</p><h2 id="supplements-title">补充规则与资料。</h2></div>
        <p class="section-aside">赛事口径、原文点评与摄影来源<br />按需展开查阅</p>
      </div>
      <div class="supplementary-list">
        <details class="appendix god-rules" id="god-rules">
          <summary>
            {'上帝·共生与第九人积分制 '}
            <span>
              {'绑定、借用、生效与结算 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="appendix-note">上帝是独创的第九人局外积分席位：不占八名选手座位，通过一名共生者参与本局，并将共生者的完整结算分独立计入赛事总榜。</p>
            <div class="judge-grid">
              <article>
                <h3>借用一项动物能力</h3>
                <p>
                  {'八名选手选角后，上帝在开局前选择一项未被 BAN 的动物技能；仅臭鼬反弹可与选手同选，其余须未被选手使用。主动赛前技能须提前申报，由裁判确认；孔雀与猫头鹰的赛前声明提交后自动确认。乌龟、熊、熊猫、刺猬、雄鸡、河豚与狗的被动在'
                    + '进入对局时自动生效。技能中的“自己”指共生者；目标、次数与证据要求沿用该动物，和选手原本的技能分开记录。'}
                </p>
              </article>
              <article>
                <h3>绑定共生者</h3>
                <p>
                  {'首局第 8 回合开始时，服务器根据完整八人排名自动绑定最后一名，包含此前已淘汰的选手，无需主动确认；缺少可靠采集证据时由裁判补录。后续每局赛前自动绑定八名选手中累计总积分末位者；同分先比个人最高单局结算分，再从末局逐局向前比'
                    + '较；全部一致时按抽签序号确定。'}
                </p>
              </article>
              <article><h3>完整积分独立计入</h3><p>共生者的基础分、技能加减分与裁判调整合计，均成为上帝该局积分。上帝作为第九人参与赛事总榜与冠军评定，八名选手的游戏座位、BAN、选角和游戏名次保持原流程。</p></article>
              <article>
                <h3>首局与跨局生效</h3>
                <p>
                  每房仅一个上帝计分席位，默认由创建者担任，可转交给已进入房间的裁判；辅助裁判可以管理赛事。首局第 8 回合绑定，但前 8 回合的效果均不生效；第 9 回合起作用于共生者，早期限定技能的声明保留并标记无效。第二局起，全部技能按原时机正常生效。
                </p>
              </article>
              <article><h3>借用限制</h3><p>上帝仅可重复借用臭鼬反弹，且臭鼬不能被 BAN；其余动物须未被选用、未被 BAN。复制、目标、次数、有效回合和积分联动均分别记录，具体技能仍以对应动物规则为准。</p></article>
            </div>
          </div>
        </details>
        <details class="appendix judge-notes">
          <summary>
            {'本次赛事口径与裁判边界 '}
            <span>
              {'已确认规则 · 现场判定 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="appendix-note">以下列出本次已确认口径，以及仍需裁判核对的游戏内边界。</p>
            <div class="judge-grid">
              <article>
                <h3>基础计分与选角顺序</h3>
                <p>
                  {'第 1–8 名默认基础积分为 9、7、6、5、4、3、2、1，裁判可在创建赛事时调整局数和基础分。后续 BAN／PICK 按累计总积分安排，同分先比个人最高单局结算分，再从末局逐局向前比较；全部相同才并列，选角此时按抽签序号'
                    + '。进入结算即公开技能与加减分明细，完赛可按局核对完整计分记录，裁判可增加加赛。'}
                </p>
              </article>
              <article>
                <h3>阶段与技能执行</h3>
                <p>
                  {'赛前申请确认后进入游戏，裁判确认完赛后进入局后发动阶段。小鹿在赛前绑定目标，局后自动计分。小猫、兔子与狐狸在生效前一回合申报，分别对全场升级酒馆、禁止升级酒馆和下一回合对手的随从数量产生限制；小猫与兔子每局各两次，狐狸最多三'
                    + '次。穿山甲进入对局自动生效；裁判确认提醒全场后，第 1、2 回合除本技能持有者外不得将随从上场，购买随从不受限。乌龟自动减半额外加分并免疫动物技能扣分。孔雀、猫头鹰的赛前声明提交后自动确认；实际对手、随从数量及胜负由裁判核对'
                    + '。'}
                </p>
              </article>
              <article>
                <h3>反弹、反甲与毒液</h3>
                <p>
                  {'臭鼬赛前赋予一人反弹，技能加减分逐条反向，指定场内效果回到发动者。给他人时，积分层分享反转后一半，场内层每次有效反转 +0.5；多层按臭鼬、鹦鹉、上帝依次处理，具体对照见下方独立规则表。刺猬继承反甲：单回合受到至少 10 点'
                    + '伤害时，作用人扣 1 分，每项反甲对每人最多扣一次。蝮蛇毒液命中自己时，原本 −2 分反转为 +2 分；毒液按指定回合当时的真实名次如实认定目标，命中巨型免疫的选手时该次毒液记 0 分变化、不扣 2 分。'}
                </p>
              </article>
              <article>
                <h3>免疫、复制与积分联动</h3>
                <p>
                  {'熊免疫全部动物技能效果，包括加分、扣分与熊猫的全局积分变化。鹦鹉复制另一名选手的有效技能，同时继承发动时机、目标限制和使用次数；复制来源会保存在赛事履历中。涉及名次积分的效果以本局初始名次分为基准；其他技能、臭鼬反弹及其收益'
                    + '、裁判修正先结算，鸳鸯对相连绑定成员统一平分；与反弹同时作用时，先平分，再把第一次平分的差值反弹一次，最后再平分一次，第二次平分不反弹、不产生收益，全组最终同分；鹦鹉复制后绑定其中一人时，三人一起平分，不逐对结算。'}
                </p>
              </article>
              <article>
                <h3>击杀与同时出局</h3>
                <p>裁判核对关键战斗的击杀归属与淘汰时点。蜘蛛投毒的击杀加减分、狮子裁决和白狼狩猎按确认记录结算；熊猫默认按最终名次计分，同回合淘汰也按名次判断先后；仅裁判主动登记同时出局时补充团宠裁定并保留说明。</p>
              </article>
              <article>
                <h3>操纵目标保密</h3>
                <p>
                  {'火烈鸟赛前秘密指定另一名玩家，结算时才公布。目标每次有效击杀，主体 +1.5；零击杀则主体 −1.5。若目标击杀主体，双方平分整局操纵加分（含这次击杀），每条各 +0.75；其他分数不参与。鹦鹉复制与上帝借用各自独立登记；首'
                    + '局上帝仅统计第 9 回合起的有效击杀。'}
                </p>
              </article>
              <article>
                <h3>鹰眼登记与通知</h3>
                <p>
                  苍鹰赛前申报后，由裁判确认发动。进入游戏后第一时间，技能主体配合裁判登记八人的英雄初始护甲；裁判核对后，系统通知实际受限制者。相关选手各自确认收到，最后由裁判在实际生效后确认完成。限制名单按英雄初始护甲判断，局中护甲变化不重新筛选。
                </p>
              </article>
              <article>
                <h3>目标选择范围</h3>
                <p>
                  {'鼠鼠、鹦鹉、鸳鸯与火烈鸟须指定其他选手；小猫、兔子、乌龟、穿山甲、河豚、狗为全场或被动效果，不指定单独目标；苍鹰赛前确认发动，进入游戏后第一时间配合裁判登记八人的英雄初始护甲，再筛选限制名单，不单独选人；狐狸的实际对手可由裁'
                    + '判在下一回合确认。臭鼬可将反弹赋予自己或他人；刺猬的伤害记录只能登记其他选手。'}
                </p>
              </article>
            </div>
          </div>
        </details>
        <details class="appendix animal-interactions" id="animal-interactions">
          <summary>
            {'动物交互 · 补充说明 '}
            <span>
              {'按动物查阅 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="appendix-note">角色卡介绍技能本身；复制、共生、免疫、反弹与积分联动的补充口径在此查阅。</p>
            <div id="interaction-common-mechanisms"><Mechanisms /></div>
            {interactions}
          </div>
        </details>
        <details class="appendix reflection-reference" id="reflection-rules">
          <summary>
            {'臭鼬反弹 · 逐动物规则表 '}
            <span>
              {'28 位动物 · 叠加与计分 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="reflection-intro">赛前将反弹赋予自己或他人。以下是已确认的玩法对照；裁判仍须核对实际触发、有效回合与战斗记录。初始名次积分、裁判调整保持原值，巨型免疫优先。</p>
            <div class="reflection-key">
              <article><h3>积分逐条反向</h3><p>加分变扣分、扣分变加分。给他人时，自己获得<strong>本层反转后变化的一半</strong>，正分加、负分扣；给自己时无额外积分。</p></article>
              <article>
                <h3>指定场内效果回到发动者</h3>
                <p>
                  {'狮子、小猫、兔子、狐狸、穿山甲与苍鹰按下表改变效果去向。乌龟的「玄甲回响」没有指定目标；若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负，再按玄甲回响结算：原负分反转后的正分减半，原正分反转后的负分免疫。原负分场景下，乌龟与'
                    + '臭鼬各获得反转后分数的一半；给他人时，每次有效场内反转'}
                  <strong>施加者 +0.5</strong>
                  。
                </p>
              </article>
              <article><h3>固定顺序，逐层处理</h3><p><strong>臭鼬 → 复制反弹的鹦鹉 → 上帝</strong>。偶数层恢复原效果；积分层收益各自独立，场内层先前的收益随之后每层反转换号。</p></article>
            </div>
            <div class="reflection-table-scroll" role="region" aria-label="28 位动物反弹规则，可横向滚动" tabIndex={0}>
              <table class="reflection-table">
                <caption>施加者积分为单层「给他人」时的变化；给自己时无额外收益。Δ 为原技能差值，d 为庇护增加的名次分。</caption>
                <colgroup><col /><col /><col /><col /></colgroup>
                <thead><tr><th scope="col">动物</th><th scope="col">原效果</th><th scope="col">反转后</th><th scope="col">施加者积分</th></tr></thead>
                <tbody>
                  <tr data-reflection-animal="1">
                    <th scope="row"><span class="reflection-animal"><span>01</span><strong>狮子</strong></span></th>
                    <td>裁决淘汰当前场上最后一名</td>
                    <td>受反弹保护的原目标不被裁决；改为淘汰发动裁决者本人，按实际名次登记</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="2">
                    <th scope="row"><span class="reflection-animal"><span>02</span><strong>大象</strong></span></th>
                    <td>第 4–8 名淘汰时自动庇护，名次积分上浮 2 位，增加 d 分</td>
                    <td>增加的技能分 +d 变 −d，实际名次保持不变</td>
                    <td class="reflection-score">−d ÷ 2</td>
                  </tr>
                  <tr data-reflection-animal="3">
                    <th scope="row"><span class="reflection-animal"><span>03</span><strong>鼠鼠</strong></span></th>
                    <td>目标最终夺冠免疫绑定；其余有效互换初始名次分，双方各产生差值 Δ</td>
                    <td>仅受反弹保护的积分接收者这一侧，技能差值 Δ 变 −Δ；另一侧按原规则结算</td>
                    <td class="reflection-score">−Δ ÷ 2</td>
                  </tr>
                  <tr data-reflection-animal="4">
                    <th scope="row"><span class="reflection-animal"><span>04</span><strong>小鹿</strong></span></th>
                    <td>有效联动使自身采用绑定者的初始名次分，差值为 Δ</td>
                    <td>自身技能差值 Δ 变 −Δ；绑定者积分仍不变</td>
                    <td class="reflection-score">−Δ ÷ 2</td>
                  </tr>
                  <tr data-reflection-animal="5">
                    <th scope="row"><span class="reflection-animal"><span>05</span><strong>乌龟</strong></span></th>
                    <td>玄甲回响：作用于乌龟的额外加分减半、扣分免疫</td>
                    <td>被臭鼬覆盖的作用于乌龟的积分，先反转再按玄甲回响：原负分变正后减半，原正分变负后免疫</td>
                    <td class="reflection-score">原负分反转后，乌龟 +½、臭鼬 +½；原正分反转后乌龟免疫、臭鼬 −½</td>
                  </tr>
                  <tr data-reflection-animal="6">
                    <th scope="row"><span class="reflection-animal"><span>06</span><strong>黄鼠狼</strong></span></th>
                    <td>窃取使自己 +1、目标 −1</td>
                    <td>受保护的自己 +1 → −1；受保护的目标 −1 → +1，各侧独立判断</td>
                    <td class="reflection-score">分别 −0.5、+0.5</td>
                  </tr>
                  <tr data-reflection-animal="7">
                    <th scope="row"><span class="reflection-animal"><span>07</span><strong>鹦鹉</strong></span></th>
                    <td>复制另一位动物，按复制动物发动技能</td>
                    <td>复制身份本身不反转；实际技能按所复制动物对应规则处理</td>
                    <td class="reflection-score">按实际复制技能的对应规则</td>
                  </tr>
                  <tr data-reflection-animal="8">
                    <th scope="row"><span class="reflection-animal"><span>08</span><strong>小猫</strong></span></th>
                    <td>下一回合全场禁止升级酒馆，包含技能主体</td>
                    <td>反转后全场升级酒馆限制按实际作用对象处理</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="9">
                    <th scope="row"><span class="reflection-animal"><span>09</span><strong>兔子</strong></span></th>
                    <td>下一回合全场必须升级酒馆，包含技能主体</td>
                    <td>按实际作用对象逐人反转：被臭鼬覆盖者改为不得升级酒馆，其余仍必须升级酒馆</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="10">
                    <th scope="row"><span class="reflection-animal"><span>10</span><strong>狐狸</strong></span></th>
                    <td>提前一回合申报，下一回合实际对手最多上 6 个随从；每局最多三次</td>
                    <td>反转后限制回到发动魅惑者的对位对手</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="11">
                    <th scope="row"><span class="reflection-animal"><span>11</span><strong>熊</strong></span></th>
                    <td>巨型免疫所有作用于自己的动物技能</td>
                    <td>不能被选为反弹对象，被免疫的效果不参与反弹</td>
                    <td class="reflection-score">0</td>
                  </tr>
                  <tr data-reflection-animal="12">
                    <th scope="row"><span class="reflection-animal"><span>12</span><strong>臭鼬</strong></span></th>
                    <td>反弹翻转当前效果，给他人时产生对应收益</td>
                    <td>多层按固定顺序继续翻转；收益不递归触发新的反弹，场内层另按后续层数处理反噬</td>
                    <td class="reflection-score">积分层取本层变化 ÷ 2；场内层初始 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="13">
                    <th scope="row"><span class="reflection-animal"><span>13</span><strong>蝮蛇</strong></span></th>
                    <td>毒液命中其他人 −2；命中自己则 +2</td>
                    <td>受保护玩家 −2 → +2；若原目标为蝮蛇本人，原技能已为 +2</td>
                    <td class="reflection-score">+1</td>
                  </tr>
                  <tr data-reflection-animal="14">
                    <th scope="row"><span class="reflection-animal"><span>14</span><strong>猴子</strong></span></th>
                    <td>预测八人不重复最终名次；每猜中一人 +1，未猜中为 0</td>
                    <td>受保护的投注者，每条猜中项 +1 变 −1；未猜中仍为 0</td>
                    <td class="reflection-score">每猜中一人 −0.5</td>
                  </tr>
                  <tr data-reflection-animal="15">
                    <th scope="row"><span class="reflection-animal"><span>15</span><strong>穿山甲</strong></span></th>
                    <td>第 1、2 回合除本技能持有者外全场不得将随从上场</td>
                    <td>反弹作用于其他选手：该选手必须上怪，无法上怪除外；作用于技能持有者：该持有者也不得上怪。偶数层反弹恢复原效果。</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="16">
                    <th scope="row"><span class="reflection-animal"><span>16</span><strong>苍鹰</strong></span></th>
                    <td>鹰眼限制英雄初始护甲高于主体者整局至多 2 次黑暗之赐</td>
                    <td>对每名受限制者分别反转：奇数层改为发动鹰眼者本局至多使用两次黑暗之赐；偶数层恢复该原目标。初始护甲筛选名单不变</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="17">
                    <th scope="row"><span class="reflection-animal"><span>17</span><strong>白狼</strong></span></th>
                    <td>狩猎每次击杀声明目标 +2，被声明目标击杀 −2</td>
                    <td>受保护的狩猎积分接收者，分别 +2 → −2、−2 → +2，真实击杀逐条计算</td>
                    <td class="reflection-score">分别 −1、+1</td>
                  </tr>
                  <tr data-reflection-animal="18">
                    <th scope="row"><span class="reflection-animal"><span>18</span><strong>蜘蛛</strong></span></th>
                    <td>其他人击杀投毒目标 −2；自己亲自击杀额外 +1</td>
                    <td>受保护的积分接收者分别 −2 → +2、+1 → −1；普通战斗伤害仍不触发</td>
                    <td class="reflection-score">分别 +1、−0.5</td>
                  </tr>
                  <tr data-reflection-animal="19">
                    <th scope="row"><span class="reflection-animal"><span>19</span><strong>鸳鸯</strong></span></th>
                    <td>苦命鸳鸯先各额外 +1；其他技能、反弹收益及裁判修正先结算，再将相连绑定成员的总分按人数平分</td>
                    <td>
                      苦命鸳鸯奖励 +1 可先反转为 −1；先平分，再把第一次平分的差值反弹一次，最后再平分一次；第二次平分不反弹、不产生收益，全组最终同分。给他人反弹时，施加者获得本层反转后实际变化的一半；自反弹无额外收益，派生分不递归反弹
                    </td>
                    <td class="reflection-score">第一次平分差值反转后的一半；苦命奖励反转 −0.5；第二次平分无收益</td>
                  </tr>
                  <tr data-reflection-animal="20">
                    <th scope="row"><span class="reflection-animal"><span>20</span><strong>熊猫</strong></span></th>
                    <td>团宠对其他人 +1／−1，自己吃鸡额外 +1，同时淘汰可为 0</td>
                    <td>受保护的积分接收者，+1 → −1、−1 → +1；吃鸡奖励 +1 → −1，0 不变</td>
                    <td class="reflection-score">分别 −0.5、+0.5、−0.5</td>
                  </tr>
                  <tr data-reflection-animal="21">
                    <th scope="row"><span class="reflection-animal"><span>21</span><strong>刺猬</strong></span></th>
                    <td>单回合对刺猬造成至少 10 点伤害者 −1，每项对每人最多一次</td>
                    <td>受保护的作用人 −1 → +1；单回合阈值与每人一次限制不变</td>
                    <td class="reflection-score">+0.5</td>
                  </tr>
                  <tr data-reflection-animal="22">
                    <th scope="row"><span class="reflection-animal"><span>22</span><strong>孔雀</strong></span></th>
                    <td>赛前选 1–2 个种族；声明回合双方所选种族随从合计均 ≥2（双种族只计一次）则各 +1；否则未达标者 −1、达标者 0</td>
                    <td>仅受保护一侧的动物技能分 +1 → −1、−1 → +1，0 不变；回合、种族与数量条件不变</td>
                    <td class="reflection-score">分别 −0.5、+0.5；0 分无收益</td>
                  </tr>
                  <tr data-reflection-animal="23">
                    <th scope="row"><span class="reflection-animal"><span>23</span><strong>猫头鹰</strong></span></th>
                    <td>白昼战胜主体者与主体各 −0.5；黑夜主体战胜对手则双方各 +0.5；黄昏不触发</td>
                    <td>仅受保护一侧的动物技能分 −0.5 → +0.5、+0.5 → −0.5；昼夜、胜负与黄昏规则不变</td>
                    <td class="reflection-score">分别 +0.25、−0.25</td>
                  </tr>
                  <tr data-reflection-animal="24">
                    <th scope="row"><span class="reflection-animal"><span>24</span><strong>雄鸡</strong></span></th>
                    <td>文：夺冠 +2；武：夺冠有护甲再 +1；勇：达标 +1（每局一次）；仁：首次真实淘汰后存活者各 +1；信：第 2–8 名扣名次数值</td>
                    <td>受保护一侧的每条五德分数逐条反向：+2 → −2、+1 → −1、−名次 → +名次；触发条件与存活名单不变，第 1 名无失信扣分</td>
                    <td class="reflection-score">文 −1；武、勇及每条仁 −0.5；信 +名次 ÷ 2</td>
                  </tr>
                  <tr data-reflection-animal="25">
                    <th scope="row"><span class="reflection-animal"><span>25</span><strong>火烈鸟</strong></span></th>
                    <td>秘密操纵目标：每次有效击杀主体 +1.5，零击杀主体 −1.5；目标击杀主体时，双方平分整局操纵加分，每条各 +0.75</td>
                    <td>仅受保护一侧的操纵技能分逐条反向：+1.5 → −1.5、+0.75 → −0.75、−1.5 → +1.5；目标保密、击杀事实与整局平分条件不变</td>
                    <td class="reflection-score">正常击杀 −0.75；平分后每条 −0.375；零击杀 +0.75</td>
                  </tr>
                  <tr data-reflection-animal="26">
                    <th scope="row"><span class="reflection-animal"><span>26</span><strong>河豚</strong></span></th>
                    <td>被真实击杀时引爆，按即时名次登记爆炸出局；自杀不触发</td>
                    <td>臭到河豚技能主体才将爆炸出局顺序倒置；臭到其他存活者则使其幸存。两种效果可同时生效，熊免疫爆炸；多名幸存者继续比赛。奇数层反转，偶数层恢复</td>
                    <td class="reflection-score">每次有效场内反转 +0.5</td>
                  </tr>
                  <tr data-reflection-animal="27">
                    <th scope="row"><span class="reflection-animal"><span>27</span><strong>狗</strong></span></th>
                    <td>处于可被击杀状态却存活过一场战斗，自己 +1</td>
                    <td>受保护一侧的苟活加分 +1 → −1；触发条件与每回合一次限制不变</td>
                    <td class="reflection-score">−0.5</td>
                  </tr>
                  <tr data-reflection-animal="28">
                    <th scope="row"><span class="reflection-animal"><span>28</span><strong>锦鲤</strong></span></th>
                    <td>服务器公开掷两颗骰子，第一颗定正负、第二颗取半点数；双六直接 +6</td>
                    <td>受保护一侧的好运来分数（含双六 +6）反转；臭鼬获得反转后变化的一半</td>
                    <td class="reflection-score">按实际变化反转</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="reflection-examples">
              <article data-reflection-example="score">
                <h3>两层积分：半分收益各自独立</h3>
                <p>A 原本狩猎 +2，臭鼬先翻为 −2、计 −1；上帝再翻回 +2、技能主体计 +1。A 最终 +2，<strong>臭鼬仍 −1</strong>，积分层的先前收益不翻回。</p>
              </article>
              <article data-reflection-example="field">
                <h3>两层场内：先前收益发生反噬</h3>
                <p>
                  臭鼬先改变效果去向、计 +0.5；上帝再反转恢复原效果、技能主体计 +0.5，同时
                  <strong>臭鼬先前的 +0.5 改为 −0.5</strong>
                  。场内层先前收益随之后每层反转换号；三层时依次为
                  <strong>+0.5／−0.5／+0.5</strong>
                  。
                </p>
              </article>
            </div>
            <p class="reflection-footnote">
              {'无效技能、0 分变化与被免疫的效果不计反转收益。各层收益不再递归触发新的反弹。鹦鹉以本人为主体，上帝以共生者为主体；首局上帝仅第 9 回合起生效。上帝仅可重复借用臭鼬反弹，且臭鼬不能被 BAN；其余动物仍须未被选用、未被 BAN。技'
                + '能次数、目标限制与有效回合仍沿用原动物规则。'}
            </p>
          </div>
        </details>
        <details class="appendix commentary-appendix">
          <summary>
            {'特邀嘉宾点评 '}
            <span>
              {'趣味锐评，含旧版描述 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="appendix-note">感谢特邀嘉宾唛唛的点评。以下保留原文末页趣味性、BAN 率、PICK 率和锐评，均为嘉宾主观评价，并非实测统计。大象、小鹿、狐狸等点评涉及旧版技能，请对照上方当前角色正文。</p>
            <div class="table-scroll">
              <table>
                <caption class="sr-only">特邀嘉宾动物园角色能力点评，含旧版表述</caption>
                <thead>
                  <tr>
                    <th scope="col">角色 · 原文描述</th>
                    <th scope="col">趣味性</th>
                    <th scope="col">BAN 率</th>
                    <th scope="col">PICK 率</th>
                    <th scope="col">嘉宾点评</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td>狮子 · 淘汰最后一名</td><td>高</td><td>高</td><td>高</td><td>丝血但战力怪气死！太出生了，我看谁还敢卖血？（坏笑）</td></tr>
                  <tr><td>大象 · 名次提升</td><td>垫底</td><td>低</td><td>中</td><td>鸡肋，1 分救不了我，低配版黄鼠狼</td></tr>
                  <tr><td>鼠鼠 · 名次对调</td><td>第一拉满！</td><td>高</td><td>高</td><td>低手神仙 pick，遇强则强</td></tr>
                  <tr><td>小鹿 · 开天眼窥</td><td>中</td><td>低</td><td>中</td><td>决赛神技能，前中期效果一般</td></tr>
                  <tr><td>乌龟 · 玄甲回响</td><td>高</td><td>低</td><td>高</td><td>加分减半、扣分免疫，稳中带狠。</td></tr>
                  <tr><td>黄鼠狼 · 偷分</td><td>高</td><td>中</td><td>高</td><td>效果不错，能瞬间改变名次，而且不影响对局操作，效果立竿见影，最后一局首选</td></tr>
                  <tr><td>鹦鹉 · 复制技能</td><td>高</td><td>低</td><td>高</td><td>盲选不亏</td></tr>
                  <tr><td>小猫 · 全场禁止升级酒馆</td><td>高</td><td>中</td><td>中</td><td>全场一起暂停升级酒馆，包含自己，节奏直接锁住。</td></tr>
                  <tr><td>兔子 · 全场必须升级酒馆</td><td>高</td><td>低</td><td>高</td><td>全场一起升级酒馆，金币规划变成共同命题。</td></tr>
                  <tr><td>狐狸 · 下回合魅惑</td><td>中</td><td>低</td><td>高</td><td>提前设限，逼对手压缩阵容。</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </details>
        <details class="appendix photo-credits">
          <summary>
            {'动物摄影来源 '}
            <span>
              {'作者署名与图片许可 '}
              <b aria-hidden="true">+</b>
            </span>
          </summary>
          <div class="appendix-inner">
            <p class="appendix-note">云端使用 {photos} 张真实动物摄影；图片缩小并转换为 WebP，展示时按卡片比例裁切。以下保留摄影作者署名、原图链接与授权协议。</p>
            {credits}
          </div>
        </details>
      </div>
    </section>
  </>;
}
