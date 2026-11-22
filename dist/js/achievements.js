(() => {
  'use strict';
  // Shared definitions for profile and catalogue cards. Dedicated identities
  // remain visible on earned profiles but are excluded from the catalogue.
  globalThis.ZOO_ACHIEVEMENTS = [
    {
      "id": "true_five_virtues_rooster",
      "title": "真·五德鸡",
      "category": "gameplay",
      "rarity": "rare",
      "descriptionLines": [
        "触发条件：以雄鸡在同一局触发文、武、勇、仁加分，且信不扣分。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🐓"
      }
    },
    {
      "id": "faux_five_virtues_rooster",
      "title": "伪·五德鸡",
      "category": "gameplay",
      "rarity": "rare",
      "descriptionLines": [
        "触发条件：以鹦鹉复制、变色龙伪装或上帝借用雄鸡，在同一局达成五德上限。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🐓"
      }
    },
    {
      "id": "divine_five_virtues_rooster",
      "title": "神·五德鸡",
      "category": "gameplay",
      "rarity": "legendary",
      "descriptionLines": [
        "触发条件：真·五德鸡与伪·五德鸡均已达成。"
      ],
      "icon": {
        "type": "emoji",
        "value": "✦"
      }
    },
    {
      "id": "unlucky_mandarin_ducks",
      "title": "苦命鸳鸯",
      "category": "gameplay",
      "rarity": "common",
      "descriptionLines": [
        "触发条件：与绑定对象分列第 7、8 名。",
        "双方均可获得，比赛时鸳鸯二人各自 +1 分。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🦆"
      }
    },
    {
      "id": "flying_together_mandarin_ducks",
      "title": "比翼双飞",
      "category": "gameplay",
      "rarity": "rare",
      "descriptionLines": [
        "触发条件：与实际绑定对象同局分列第 1、2 名。",
        "双方均可获得，仅为成就，不额外加分。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🕊️"
      }
    },
    {
      "id": "great_sage_monkey",
      "title": "齐天大圣",
      "category": "gameplay",
      "rarity": "mythic",
      "descriptionLines": [
        "在同一局的猴子竞猜中，全部猜中选手最终名次。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🐵"
      }
    },
    {
      "id": "stone_monkey",
      "title": "山中石猴",
      "category": "gameplay",
      "rarity": "common",
      "descriptionLines": [
        "在同一局的猴子竞猜中，所有名次均未猜中。"
      ],
      "icon": {
        "type": "emoji",
        "value": "🐵"
      }
    },
    {
      "id": "golden_miner",
      "title": "黄金矿工",
      "category": "gameplay",
      "rarity": "rare",
      "descriptionLines": [
        "本局结束时，铸币上限至少达到 18，伴侣自动核验，缺少记录时由裁判确认。"
      ],
      "icon": { "type": "emoji", "value": "🪙" }
    },
    {
      "id": "million_pounds",
      "title": "百万英镑",
      "category": "gameplay",
      "rarity": "legendary",
      "hiddenUntilEarned": true,
      "descriptionLines": [
        "你是说...你把银行撬开了？",
        "本局结束时，铸币上限达到 99，伴侣自动核验，缺少记录时由裁判确认。"
      ],
      "icon": { "type": "emoji", "value": "🏦" }
    },
    {
      "id": "deer_spirit_guardian",
      "title": "鹿灵守护",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "小鹿原名次积分为 2 或 3，最终实际采用目标的 7 或 9 名次积分。",
        "鹦鹉复制或上帝借用技能达成时同样有效。"
      ],
      "icon": { "type": "emoji", "value": "🦌" }
    },
    {
      "id": "king_of_forest",
      "title": "森林之王",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "决赛仅剩两名选手时，以狮子裁决另一名选手为第二名，并夺得冠军。",
        "鹦鹉复制或上帝借用技能达成时同样有效。"
      ],
      "icon": { "type": "emoji", "value": "🦁" }
    },
    {
      "id": "jungle_king_wolf",
      "title": "丛林之王",
      "category": "gameplay",
      "rarity": "epic",
      "descriptionLines": [
        "以白狼在同一局中真正击杀全部 3 个指定目标。",
        "鹦鹉复制或上帝借用技能达成时同样有效。"
      ],
      "icon": { "type": "emoji", "value": "🐺" }
    },
    {
      "id": "being_targeted",
      "title": "被...被针对了！",
      "category": "gameplay",
      "rarity": "common",
      "descriptionLines": [
        "在 BO2 及以上的完整赛事中，至少参赛 2 局，且每局都是第 8 名，或每局最终结算分都为负。"
      ],
      "icon": { "type": "emoji", "value": "🎯" }
    },
    {
      "id": "panda_savior",
      "title": "救世英熊",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "以熊猫夺冠，触发团宠的全场奖励。"
      ],
      "icon": { "type": "emoji", "value": "🐼" }
    },
    {
      "id": "turtle_breath",
      "title": "龟息大法",
      "category": "gameplay",
      "rarity": "rare",
      "descriptionLines": [
        "同一局中，玄甲实际免除的技能扣分累计至少 3 分。"
      ],
      "icon": { "type": "emoji", "value": "🐢" }
    },
    {
      "id": "chosen_one_koi",
      "title": "天选之子",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "锦鲤的两颗骰子均掷出 6，触发好运来彩蛋。"
      ],
      "icon": { "type": "emoji", "value": "🎲" }
    },
    {
      "id": "bomb_defusal_expert",
      "title": "拆弹专家",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "以河豚夺冠，整局未触发毒液飞溅。"
      ],
      "icon": { "type": "emoji", "value": "🐡" }
    },
    {
      "id": "fallen_lion_king",
      "title": "王者落幕",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "狮子发动裁决，最终实际淘汰自己。"
      ],
      "icon": { "type": "emoji", "value": "🦁" }
    },
    {
      "id": "hello_npc",
      "title": "NPC，你好！",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "完整 BO2 及以上赛事中，实际参赛至少两局，逐笔均无动物技能加减分。",
        "基础名次分不计；加减相抵不算。"
      ],
      "icon": { "type": "emoji", "value": "🪑" }
    },
    {
      "id": "mastermind_flamingo",
      "title": "幕后凶手",
      "category": "gameplay",
      "rarity": "epic",
      "descriptionLines": [
        "火烈鸟的操纵目标在同一局真正淘汰至少三名选手。"
      ],
      "icon": { "type": "emoji", "value": "🦩" }
    },
    {
      "id": "comeback_dog",
      "title": "逆转乾坤",
      "category": "gameplay",
      "rarity": "uncommon",
      "descriptionLines": [
        "狗连续至少两个回合触发苟活加分，最终夺冠。",
        "战斗开始时有寒冰屏障的回合不计。"
      ],
      "icon": { "type": "emoji", "value": "🐕" }
    },
    {
      "id": "eight_sided_dust",
      "title": "八面落尘",
      "category": "gameplay",
      "rarity": "common",
      "descriptionLines": [
        "持有雄鸡「五德」并以第 8 名出局。",
        "本体、鹦鹉复制、上帝借用均算；投降出局不算，信的扣分被反弹或免疫仍解锁。"
      ],
      "icon": { "type": "emoji", "value": "🪶" }
    },
    {
      "id": "player_tutorial",
      "title": "选手证",
      "category": "tutorial",
      "rarity": "rare",
      "descriptionLines": [
        "使用已通过邀请码认证的账户完成选手教程，三局演练结束后自动获得。",
        "记录选手教程毕业认证。"
      ],
      "icon": {
        "type": "svg",
        "path": "M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 21v-2a7 7 0 0 1 14 0v2"
      },
      "actionHref": "/arena?demo=player",
      "actionLabel": "进入选手教程",
      "mode": "player",
      "cardTitle": "选手教程毕业认证",
      "caption": "认识入座、选角与技能登记，完成你的第一场演练。",
      "unlocked": "你已掌握选手的比赛流程。"
    },
    {
      "id": "judge_tutorial",
      "title": "裁判证",
      "category": "tutorial",
      "rarity": "rare",
      "descriptionLines": [
        "完成至少 3 局已确认结算的真实选手比赛后，可进入裁判教程。",
        "使用已通过邀请码认证的账户完成教程后自动获得裁判认证；已通过教程者达到 3 局后自动解锁。",
        "获得认证后可创建和主持赛事。"
      ],
      "icon": {
        "type": "svg",
        "path": "M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z"
      },
      "actionHref": "/arena?demo=judge",
      "actionLabel": "进入裁判教程",
      "mode": "judge",
      "cardTitle": "裁判教程毕业认证",
      "caption": "完成至少 3 局真实选手比赛与裁判教程，解锁裁判身份。",
      "unlocked": "裁判身份已解锁，可以创建和主持赛事。"
    },
    {
      "id": "founder",
      "title": "动物园玩法创始人",
      "category": "identity",
      "rarity": "mythic",
      "descriptionLines": [
        "通过动物园玩法创始人身份邀请码注册或兑换后获得。",
        "该身份提供 500 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "m3 7 4 4 5-7 5 7 4-4-2 13H5L3 7Zm3 9h12M10 2h4"
      },
      "actionHref": "/profile#invites",
      "actionLabel": "兑换身份邀请",
      "catalogHidden": true
    },
    {
      "id": "tavern_founder",
      "title": "萌友小酒馆创始人",
      "category": "identity",
      "rarity": "mythic",
      "descriptionLines": [
        "通过萌友小酒馆创始人身份邀请码注册或兑换后获得。",
        "该身份提供 99 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "M4 8h13v9a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8Zm13 2h2a3 3 0 0 1 0 6h-2M7 2v3m4-3v3m4-3v3"
      },
      "actionHref": "/profile#invites",
      "actionLabel": "兑换身份邀请",
      "catalogHidden": true
    },
    {
      "id": "developer",
      "title": "网站开发者",
      "category": "identity",
      "rarity": "legendary",
      "descriptionLines": [
        "通过网站开发者身份邀请码注册或兑换后获得。",
        "该身份可不限量分发邀请，并创建带身份的邀请码。"
      ],
      "icon": {
        "type": "svg",
        "path": "m8 6-5 6 5 6m8-12 5 6-5 6m-3-15-2 18"
      },
      "actionHref": "/profile#invites",
      "actionLabel": "兑换身份邀请",
      "catalogHidden": true
    },
    {
      "id": "management",
      "title": "小酒馆管理",
      "category": "identity",
      "rarity": "epic",
      "descriptionLines": [
        "填写申请表单或联系管理沟通建设意愿，通过管理身份邀请码注册或兑换后获得。",
        "该身份提供 8 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6l-9-4Zm-4 10 3 3 5-6"
      },
      "actionHref": "/profile#achievements",
      "actionLabel": "填写管理申请",
      "hint": "点击填写表单申请，或直接联系萌友小酒馆管理沟通建设想法。"
    },
    {
      "id": "sponsor",
      "opportunityTitle": "赞助伙伴",
      "title": "赞助者",
      "category": "identity",
      "rarity": "epic",
      "descriptionLines": [
        "通过赞助身份邀请码注册或兑换后获得；可在个人主页查看赞助方式、提交赞助想法。",
        "该身份提供 5 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "m3 8 4-5h10l4 5-9 13L3 8Zm0 0h18M7 3l5 18 5-18M7 3l5 5 5-5"
      },
      "actionHref": "/profile#achievements",
      "actionLabel": "了解赞助方式",
      "hint": "点击填写表单告知意愿或直接联系管理沟通具体事项。"
    },
    {
      "id": "zoo_promoter",
      "title": "动物园信使",
      "category": "identity",
      "rarity": "epic",
      "hiddenUntilEarned": true,
      "descriptionLines": [
        "使用动物园宣发身份码注册或兑换后获得。",
        "每枚宣发身份码增加 100 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "M2 17l6-4C6 10 5 7 5 3c3 3 7 5 10 6l2 2c1-2 3-3 4-2l2 1-2 1c-1 4-5 7-9 6l-5 3 2-4-6 2z"
      }
    },
    {
      "id": "zoo_chair",
      "title": "动物园议长",
      "category": "identity",
      "rarity": "epic",
      "hiddenUntilEarned": true,
      "descriptionLines": [
        "共议百兽新章，守望动物园的每一个好点子。"
      ],
      "icon": {
        "type": "svg",
        "path": "M7 18H5l-3 3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-2M9 12c-1.5 1-2 3 0 3.5 1 .3 2-.5 3-.5s2 1 3 .5c2-.5 1.5-2.5 0-3.5-1-.8-1.5-2-3-2s-2 1.2-3 2ZM6.5 9l.5 1m3-4 .5 1m3-1-.5 1m4 2-.5 1"
      },
      "actionHref": "/discussions",
      "actionLabel": "前往动物议事厅"
    },
    {
      "id": "co_creator",
      "title": "共同创作者",
      "category": "identity",
      "rarity": "uncommon",
      "descriptionLines": [
        "在动物议事厅发起议题，自己的议题获采纳后自动获得。",
        "每个获采纳的自有议题提供 1 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "m14 4 6 6M3 21l5-1L21 7a2.1 2.1 0 0 0-4-4L4 16l-1 5Zm1-5 4 4M3 3h5M3 7h3M14 21h7"
      },
      "actionHref": "/discussions",
      "actionLabel": "前往动物议事厅",
      "hint": "在动物议事厅参与策划，自己的议题被采纳后即可获得"
    },
    {
      "id": "god_service_apprentice",
      "title": "见习上帝",
      "category": "identity",
      "rarity": "rare",
      "hiddenUntilEarned": true,
      "catalogHidden": true,
      "godService": { "tier": "apprentice", "requiredTournaments": 1 },
      "descriptionLines": [
        "累计以上帝或辅助裁判身份参与 1 场已有确认结算的赛事。"
      ],
      "caption": "星图初启，秩序自此有光。",
      "icon": { "type": "svg", "path": "m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z" },
      "actionHref": "/god-bureau",
      "actionLabel": "前往神明调度局"
    },
    {
      "id": "god_service_junior",
      "title": "初级上帝",
      "category": "identity",
      "rarity": "uncommon",
      "hiddenUntilEarned": true,
      "catalogHidden": true,
      "godService": { "tier": "junior", "requiredTournaments": 5 },
      "descriptionLines": [
        "累计以上帝或辅助裁判身份参与 5 场已有确认结算的赛事。"
      ],
      "caption": "循星履任，守护每一次调度。",
      "icon": { "type": "svg", "path": "m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z" },
      "actionHref": "/god-bureau",
      "actionLabel": "前往神明调度局"
    },
    {
      "id": "god_service_senior",
      "title": "资深上帝",
      "category": "identity",
      "rarity": "epic",
      "hiddenUntilEarned": true,
      "catalogHidden": true,
      "godService": { "tier": "senior", "requiredTournaments": 15 },
      "descriptionLines": [
        "累计以上帝或辅助裁判身份参与 15 场已有确认结算的赛事。"
      ],
      "caption": "阅尽群星，仍为战局守序。",
      "icon": { "type": "svg", "path": "m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z" },
      "actionHref": "/god-bureau",
      "actionLabel": "前往神明调度局"
    },
    {
      "id": "god_service_master",
      "title": "宗师上帝",
      "category": "identity",
      "rarity": "legendary",
      "hiddenUntilEarned": true,
      "catalogHidden": true,
      "godService": { "tier": "master", "requiredTournaments": 30 },
      "descriptionLines": [
        "累计以上帝或辅助裁判身份参与 30 场已有确认结算的赛事。"
      ],
      "caption": "群星有序，万象皆循其轨。",
      "icon": { "type": "svg", "path": "m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z" },
      "actionHref": "/god-bureau",
      "actionLabel": "前往神明调度局"
    },
    {
      "id": "beta_cup_20261017_player",
      "title": "第一届动物园比赛 · 百兽同行",
      "displayTitle": "百兽同行",
      "category": "identity",
      "rarity": "legendary",
      "hiddenUntilEarned": true,
      "descriptionLines": [
        "以选手身份参加第一届动物园比赛。",
        "八席同游，百兽同行。"
      ],
      "caption": "八席同游，百兽同行。",
      "commemorative": {
        "eventTitle": "第一届动物园比赛",
        "role": "选手",
        "date": "2026.10.17"
      },
      "icon": {
        "type": "svg",
        "path": "M8 14c-3 4 0 7 4 5 4 2 7-1 4-5l-2-2a3 3 0 0 0-4 0l-2 2ZM6 8v1m4-4v2m4-2v2m4 1v1"
      }
    },
    {
      "id": "beta_cup_20261017_judge",
      "title": "第一届动物园比赛 · 星穹守望",
      "displayTitle": "星穹守望",
      "category": "identity",
      "rarity": "legendary",
      "hiddenUntilEarned": true,
      "descriptionLines": [
        "以裁判身份参与第一届动物园比赛。",
        "守望战局，共赴星穹。"
      ],
      "caption": "守望战局，共赴星穹。",
      "commemorative": {
        "eventTitle": "第一届动物园比赛",
        "role": "裁判",
        "date": "2026.10.17"
      },
      "icon": {
        "type": "svg",
        "path": "M8 14c-3 4 0 7 4 5 4 2 7-1 4-5l-2-2a3 3 0 0 0-4 0l-2 2ZM6 8v1m4-4v2m4-2v2m4 1v1"
      }
    },
    {
      "id": "beta",
      "title": "初创园长",
      "category": "identity",
      "rarity": "epic",
      "descriptionLines": [
        "通过初创园长身份邀请码注册或兑换后获得。",
        "该身份提供 2 枚普通邀请码分发额度。"
      ],
      "icon": {
        "type": "svg",
        "path": "M12 21v-9M12 13C5 14 3 9 3 4c6 0 10 3 9 9Zm0 3c0-5 3-8 9-8 0 6-3 9-9 8Z"
      },
      "actionHref": "/profile#invites",
      "actionLabel": "兑换身份邀请",
      "catalogHidden": true
    }
  ];
})();
