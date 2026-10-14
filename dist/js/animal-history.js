// Animal designer credits and rule history backfilled from source PDFs, public discussions, Git and user confirmations.
// PDF metadata and code timestamps do not establish release dates or original authorship.
// Explicitly confirmed designer credits are maintained in docs/rules-history/animal-credits-1013.json.
window.ZOO_ANIMAL_HISTORY = {
  "1": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-15",
        "dateKind": "议题应用记录时间",
        "summary": "应用狮子技能发动时机改动",
        "before": "发动时指定当前场上最后一名，立即执行淘汰。",
        "after": "本回合只登记发动；下一回合最后一个真实出局者成为裁决对象，发动者也可能成为对象。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：狮子 · 修改技能发动时机",
            "url": "/discussions?topic=9a773477-cd99-47fa-88e0-a72957e00e10",
            "kind": "proposal"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "changed",
        "revisionId": "topic-9a773477-cd99-47fa-88e0-a72957e00e10",
        "revisionAuthor": {
          "name": "议事厅采纳记录",
          "names": [
            "议事厅采纳记录"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "采纳记录作者",
          "description": "议事厅已采纳的狮子规则改动。",
          "sourceUrl": "/discussions?topic=9a773477-cd99-47fa-88e0-a72957e00e10"
        },
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "指定当前末位，直接淘汰。",
            "after": "本回合发动，下回合最后一个出局者接受裁决。"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "第 10 回合起可指定当前末位淘汰。",
            "after": "第 10 回合起只登记发动回合；下一回合最后一个真实出局者成为裁决对象。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "登记并通知当前目标。",
            "after": "发动时登记回合即可，无需指定目标或登记存活名单。"
          }
        ]
      },
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "狮子交互说明整理",
        "before": "裁决目标受奇数层反弹保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原目标。\n巨型保护的选手不能成为裁决的作用目标；反弹后也须检查实际作用人的免疫。",
        "after": "裁决对象受到奇数层臭鼬「反弹」保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原对象。\n受熊「巨型」保护的选手不能成为裁决的作用目标；臭鼬「反弹」改变目标后，也须检查实际作用人的免疫。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "裁决目标受奇数层反弹保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原目标。\n巨型保护的选手不能成为裁决的作用目标；反弹后也须检查实际作用人的免疫。",
            "after": "裁决对象受到奇数层臭鼬「反弹」保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原对象。\n受熊「巨型」保护的选手不能成为裁决的作用目标；臭鼬「反弹」改变目标后，也须检查实际作用人的免疫。"
          }
        ],
        "revisionId": "animal-1-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
        "after": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。第 10 回合准备阶段开始后即可向裁判申请。倘若你不是当前场上最后一名，即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "裁决",
            "after": "裁决"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "自己不是当前最后一名时，可令最后一名按当时排名出局。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "淘汰当前最后一名"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "第10回合起用"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
            "after": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。第 10 回合准备阶段开始后即可向裁判申请。倘若你不是当前场上最后一名，即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "裁判先确认收到，自动通知实际目标；目标确认收到后配合执行，裁判在实际生效后确认完成。"
          }
        ],
        "revisionId": "animal-1-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "自己不是当前最后一名时，可令最后一名按当时排名出局。",
        "after": "第 10 回合起，自己非最后一名时可令最后一名按当前排名出局；决赛圈自己第 1 名可淘汰第 2 名。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "自己不是当前最后一名时，可令最后一名按当时排名出局。",
            "after": "第 10 回合起，自己非最后一名时可令最后一名按当前排名出局；决赛圈自己第 1 名可淘汰第 2 名。"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。第 10 回合准备阶段开始后即可向裁判申请。倘若你不是当前场上最后一名，即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
            "after": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。第 10 回合准备阶段开始后即可向裁判申请。倘若你不是当前场上最后一名，即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局；决赛圈自己第 1 名时，可以淘汰第 2 名玩家。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "裁判先确认收到，自动通知实际目标；目标确认收到后配合执行，裁判在实际生效后确认完成。",
            "after": "裁判先确认收到，自动通知实际目标；目标确认收到后停止操作并配合执行，裁判在实际生效后确认完成。"
          }
        ],
        "revisionId": "animal-1-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "第 10 回合起，自己非最后一名时可令最后一名按当前排名出局；决赛圈自己第 1 名可淘汰第 2 名。",
        "after": "指定当前末位，直接淘汰。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "第 10 回合起，自己非最后一名时可令最后一名按当前排名出局；决赛圈自己第 1 名可淘汰第 2 名。",
            "after": "指定当前末位，直接淘汰。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "淘汰当前最后一名",
            "after": "狮王出手，末位出局"
          }
        ],
        "revisionId": "animal-1-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。",
        "after": "每局第 10 回合准备阶段起，可发动 1 次「裁决」。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局第 10 回合开始后，你拥有 1 次「裁决」机会。第 10 回合准备阶段开始后即可向裁判申请。倘若你不是当前场上最后一名，即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局；决赛圈自己第 1 名时，可以淘汰第 2 名玩家。",
            "after": "每局第 10 回合准备阶段起，可发动 1 次「裁决」。你不是当前场上最后一名时，可令当前末位按此刻名次直接淘汰；决赛圈中，你为第 1 名时可淘汰第 2 名。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "裁判先确认收到，自动通知实际目标；目标确认收到后停止操作并配合执行，裁判在实际生效后确认完成。",
            "after": "裁判先确认收到并通知目标；目标确认收到后停止操作，实际淘汰后由裁判确认完成。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "裁决目标受奇数层反弹保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原目标。\n巨型保护的选手不能成为裁决的作用目标；反弹后也须检查实际作用人的免疫。"
          }
        ],
        "revisionId": "animal-1-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "裁决"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "兽王威慑"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "大后期杀器，无解抬人手段。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-1-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 1、2 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局第10回合开始后你拥有1次「裁决」机会。在第10回合准备阶段开始后，即可向裁判申请。倘若你不是当前场上最后一名即可发动，令当前场上最后一名玩家以此刻排名直接淘汰出局。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-1-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "2": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "唛唛唛朴#5320",
      "names": [
        "唛唛唛朴#5320"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "大象交互说明整理",
        "before": "庇护增加的名次积分差值作为技能分处理，可被反弹；实际名次不变。\n鹦鹉复制后同样自动生效；首局上帝借用仅对第 9 回合起的淘汰生效。",
        "after": "庇护增加的名次积分差值按动物技能分处理，可被臭鼬「反弹」反转；实际名次不变。\n通过鹦鹉「复制」取得庇护后，同样自动生效；首局上帝「共生」借用庇护，仅对第 9 回合起的淘汰生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "庇护增加的名次积分差值作为技能分处理，可被反弹；实际名次不变。\n鹦鹉复制后同样自动生效；首局上帝借用仅对第 9 回合起的淘汰生效。",
            "after": "庇护增加的名次积分差值按动物技能分处理，可被臭鼬「反弹」反转；实际名次不变。\n通过鹦鹉「复制」取得庇护后，同样自动生效；首局上帝「共生」借用庇护，仅对第 9 回合起的淘汰生效。"
          }
        ],
        "revisionId": "animal-2-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮2位，位于前3名时不可发动。",
        "after": "每局拥有 1 次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮 2 位；位于前 3 名时不可发动。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "庇护",
            "after": "庇护"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "出局后按高两位的名次计分；前 3 名不可用，实际排名不变。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "名次积分上浮 2 位"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "淘汰时申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮2位，位于前3名时不可发动。",
            "after": "每局拥有 1 次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮 2 位；位于前 3 名时不可发动。"
          }
        ],
        "revisionId": "animal-2-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "出局后按高两位的名次计分；前 3 名不可用，实际排名不变。",
        "after": "被淘汰时名次积分上浮 2 位；前 3 名不可发动，实际排名不变。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "出局后按高两位的名次计分；前 3 名不可用，实际排名不变。",
            "after": "被淘汰时名次积分上浮 2 位；前 3 名不可发动，实际排名不变。"
          }
        ],
        "revisionId": "animal-2-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-08T22:53:23+08:00",
        "dateKind": "代码记录时间",
        "summary": "大象庇护改为淘汰时自动生效",
        "before": "被淘汰时名次积分上浮 2 位；前 3 名不可发动，实际排名不变。",
        "after": "第 4–8 名淘汰时自动生效，名次积分上浮 2 位；实际名次不变。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：74e3f77",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/74e3f7799097af1fe3ad7de387aad35c61689739",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "被淘汰时名次积分上浮 2 位；前 3 名不可发动，实际排名不变。",
            "after": "第 4–8 名淘汰时自动生效，名次积分上浮 2 位；实际名次不变。"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "淘汰时申报",
            "after": "淘汰时自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有 1 次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮 2 位；位于前 3 名时不可发动。",
            "after": "本局拥有被动技能「庇护」。第 4–8 名淘汰时，自动采用原名次上浮 2 位的初始名次积分，无需选手申请或裁判确认技能；前 3 名不生效，实际名次不变。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "按已登记的真实淘汰名次结算；撤回或更正出局记录时自动重算。鹦鹉复制同样自动生效；首局上帝借用仍只在第 9 回合起的淘汰中生效。"
          }
        ],
        "revisionId": "animal-2-commit-74e3f7799097af1fe3ad7de387aad35c61689739",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "第 4–8 名淘汰时自动生效，名次积分上浮 2 位；实际名次不变。",
        "after": "淘汰时按更高名次的基础分结算。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "第 4–8 名淘汰时自动生效，名次积分上浮 2 位；实际名次不变。",
            "after": "淘汰时按更高名次的基础分结算。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "名次积分上浮 2 位",
            "after": "厚甲保分，淘汰少扣"
          }
        ],
        "revisionId": "animal-2-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局拥有被动技能「庇护」。",
        "after": "淘汰时自动生效，无需选手申请或裁判确认。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局拥有被动技能「庇护」。第 4–8 名淘汰时，自动采用原名次上浮 2 位的初始名次积分，无需选手申请或裁判确认技能；前 3 名不生效，实际名次不变。",
            "after": "淘汰时自动生效，无需选手申请或裁判确认。最终为第 4–8 名时，采用原名次上浮 2 位的初始名次积分；前 3 名不生效，实际名次不变。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "按已登记的真实淘汰名次结算；撤回或更正出局记录时自动重算。鹦鹉复制同样自动生效；首局上帝借用仍只在第 9 回合起的淘汰中生效。",
            "after": "按真实淘汰名次结算；更正出局记录后重新计算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "庇护增加的名次积分差值作为技能分处理，可被反弹；实际名次不变。\n鹦鹉复制后同样自动生效；首局上帝借用仅对第 9 回合起的淘汰生效。"
          }
        ],
        "revisionId": "animal-2-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮1位，位于前3名时不可发动。例：原本结算第7名，发动庇护变成第6名，对应积分按第6名算。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "庇护"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "厚甲庇护"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮1位，位于前3名时不可发动。例：原本结算第7名，发动庇护变成第6名，对应积分按第6名算。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "保分兜底，防止一波速八。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-2-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版：大象庇护：名次积分上浮 1 位改为 2 位",
        "before": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮1位，位于前3名时不可发动。例：原本结算第7名，发动庇护变成第6名，对应积分按第6名算。",
        "after": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮2位，位于前3名时不可发动。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 2 页",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则",
            "before": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮1位，位于前3名时不可发动。例：原本结算第7名，发动庇护变成第6名，对应积分按第6名算。",
            "after": "每局拥有1次「庇护」。当你本局被淘汰出局时，可发动庇护，名次积分上浮2位，位于前3名时不可发动。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-2-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "3": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558、唛唛唛朴#5320",
      "names": [
        "大嘟丨落叶#5558",
        "唛唛唛朴#5320"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "鼠鼠交互说明整理",
        "before": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n有效原生鼠鼠与复制鼠鼠的鹦鹉选择同一目标时，目标仅按原生鼠鼠互换结算；鹦鹉仍采用目标的初始名次积分。原生鼠鼠第 8 名或未获批准时不占此优先级。\n互换产生的技能差值逐人处理反弹，仅反转受保护一侧，另一侧不变。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生鼠鼠与鹦鹉复制鼠鼠之间转换，仍不能连续指定同一人。",
        "after": "通过鹦鹉「复制」或上帝「共生」取得本技能时，均按实际技能主体的最终名次判断第 8 名条件。\n有效原生鼠鼠与通过鹦鹉「复制」取得本技能的玩家选择同一目标时，目标仅按原生鼠鼠互换结算；复制者仍采用目标的初始名次积分。原生鼠鼠第 8 名或未获批准时不占此优先级。\n互换产生的技能差值逐人处理臭鼬「反弹」，仅反转受保护的一侧，另一侧不变。\n连续两局的目标限制按同一技能所有者与实际技能检查：在原生鼠鼠与通过鹦鹉「复制」取得本技能之间转换，仍不能连续指定同一人。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n有效原生鼠鼠与复制鼠鼠的鹦鹉选择同一目标时，目标仅按原生鼠鼠互换结算；鹦鹉仍采用目标的初始名次积分。原生鼠鼠第 8 名或未获批准时不占此优先级。\n互换产生的技能差值逐人处理反弹，仅反转受保护一侧，另一侧不变。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生鼠鼠与鹦鹉复制鼠鼠之间转换，仍不能连续指定同一人。",
            "after": "通过鹦鹉「复制」或上帝「共生」取得本技能时，均按实际技能主体的最终名次判断第 8 名条件。\n有效原生鼠鼠与通过鹦鹉「复制」取得本技能的玩家选择同一目标时，目标仅按原生鼠鼠互换结算；复制者仍采用目标的初始名次积分。原生鼠鼠第 8 名或未获批准时不占此优先级。\n互换产生的技能差值逐人处理臭鼬「反弹」，仅反转受保护的一侧，另一侧不变。\n连续两局的目标限制按同一技能所有者与实际技能检查：在原生鼠鼠与通过鹦鹉「复制」取得本技能之间转换，仍不能连续指定同一人。"
          }
        ],
        "revisionId": "animal-3-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。",
        "after": "每局拥有 1 次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才与指定玩家互换初始名次积分；若本人第 8 名出局，整项互换不生效，双方保留各自初始名次积分。指定玩家第 8 名不影响本人非第 8 名时的互换。连续两局不可指定同一名玩家。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "偷梁换柱",
            "after": "偷梁换柱"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前指定另一名玩家，自己非第 8 名时互换初始名次积分；自己第 8 名出局时双方均不互换，连续两局不可选同一人。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "非第8名时互换名次积分"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。",
            "after": "每局拥有 1 次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才与指定玩家互换初始名次积分；若本人第 8 名出局，整项互换不生效，双方保留各自初始名次积分。指定玩家第 8 名不影响本人非第 8 名时的互换。连续两局不可指定同一名玩家。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "鹦鹉复制时以鹦鹉本人判断第 8 名条件；上帝借用时以共生者判断。有效鼠鼠与复制鼠鼠的鹦鹉选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。互换只读取初始名次积分，其他技能加减分与裁判调整仍独立结算。"
          }
        ],
        "revisionId": "animal-3-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前指定另一名玩家，自己非第 8 名时互换初始名次积分；自己第 8 名出局时双方均不互换，连续两局不可选同一人。",
        "after": "指定一人，结算时交换双方名次积分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前指定另一名玩家，自己非第 8 名时互换初始名次积分；自己第 8 名出局时双方均不互换，连续两局不可选同一人。",
            "after": "指定一人，结算时交换双方名次积分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "非第8名时互换名次积分",
            "after": "偷换名次，积分互换"
          }
        ],
        "revisionId": "animal-3-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每局拥有 1 次「偷梁换柱」机会。",
        "after": "每局赛前指定一名其他玩家，结算时交换双方初始名次积分。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有 1 次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才与指定玩家互换初始名次积分；若本人第 8 名出局，整项互换不生效，双方保留各自初始名次积分。指定玩家第 8 名不影响本人非第 8 名时的互换。连续两局不可指定同一名玩家。",
            "after": "每局赛前指定一名其他玩家，结算时交换双方初始名次积分。你为第 8 名时整项互换无效，双方保留原分；目标为第 8 名不影响互换。每局限 1 次，连续两局不能指定同一人。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "鹦鹉复制时以鹦鹉本人判断第 8 名条件；上帝借用时以共生者判断。有效鼠鼠与复制鼠鼠的鹦鹉选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。互换只读取初始名次积分，其他技能加减分与裁判调整仍独立结算。",
            "after": "只交换初始名次积分，双方其他技能分与裁判修正各自计算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n有效原生鼠鼠与复制鼠鼠的鹦鹉选择同一目标时，目标仅按原生鼠鼠互换结算；鹦鹉仍采用目标的初始名次积分。原生鼠鼠第 8 名或未获批准时不占此优先级。\n互换产生的技能差值逐人处理反弹，仅反转受保护一侧，另一侧不变。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生鼠鼠与鹦鹉复制鼠鼠之间转换，仍不能连续指定同一人。"
          }
        ],
        "revisionId": "animal-3-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "version": "1013",
        "date": "2026-10-12T19:21:02.196Z",
        "dateKind": "议题应用记录时间",
        "summary": "鼠鼠绑定目标夺冠时免疫互换",
        "before": "你为第 8 名时整项互换无效，双方保留原分；目标为第 8 名不影响互换。",
        "after": "目标最终第 1 名时免疫绑定，双方保留原分；你为第 8 名时整项互换也无效，目标为第 8 名不影响互换。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "意见来源：鼠鼠被绑人吃鸡免疫 · 大嘟丨落叶#5558",
            "url": "/discussions?topic=59080eff-28b8-4c89-a9b6-d762dd0c59ee",
            "kind": "proposal",
            "author": "大嘟丨落叶#5558"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局赛前指定一名其他玩家，结算时交换双方初始名次积分。你为第 8 名时整项互换无效，双方保留原分；目标为第 8 名不影响互换。每局限 1 次，连续两局不能指定同一人。",
            "after": "每局赛前指定一名其他玩家，结算时交换双方初始名次积分。目标最终第 1 名时免疫绑定，双方保留原分；你为第 8 名时整项互换也无效，目标为第 8 名不影响互换。每局限 1 次，连续两局不能指定同一人。"
          }
        ],
        "revisionId": "animal-3-proposal-59080eff-28b8-4c89-a9b6-d762dd0c59ee",
        "revisionAuthor": {
          "name": "大嘟丨落叶#5558",
          "names": [
            "大嘟丨落叶#5558"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=59080eff-28b8-4c89-a9b6-d762dd0c59ee"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 1、2 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "偷梁换柱"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "投机取巧"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "以小博大，单车变摩托！"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-3-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 2 页",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局拥有1次「偷梁换柱」机会。每局比赛开始前，可私聊裁判指定另一名玩家，本局游戏结束后你同这名指定玩家的名次积分互换，连续两局不可指定同一名玩家。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-3-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "4": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "灼眼的杀手#51183、大嘟丨落叶#5558",
      "names": [
        "灼眼的杀手#51183",
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "小鹿交互说明整理",
        "before": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n联动产生的技能差值可被反弹，绑定目标的积分仍不变。",
        "after": "通过鹦鹉「复制」或上帝「共生」取得联动时，均按实际技能主体的最终名次判断第 8 名条件。\n联动产生的技能差值可被臭鼬「反弹」反转，绑定目标的积分仍不变。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n联动产生的技能差值可被反弹，绑定目标的积分仍不变。",
            "after": "通过鹦鹉「复制」或上帝「共生」取得联动时，均按实际技能主体的最终名次判断第 8 名条件。\n联动产生的技能差值可被臭鼬「反弹」反转，绑定目标的积分仍不变。"
          }
        ],
        "revisionId": "animal-4-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「联动」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
        "after": "本局游戏中拥有技能「联动」。每局比赛前可指定一名玩家进行关联绑定，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才采用绑定玩家的初始名次积分，目标积分不变；若本人第 8 名出局，联动不生效，保留自身初始第 8 名积分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "联动",
            "after": "联动"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前绑定一名玩家，自己非第 8 名时采用其初始名次积分；第 8 名出局时联动无效。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "非第八名时采用目标名次积分"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「联动」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
            "after": "本局游戏中拥有技能「联动」。每局比赛前可指定一名玩家进行关联绑定，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才采用绑定玩家的初始名次积分，目标积分不变；若本人第 8 名出局，联动不生效，保留自身初始第 8 名积分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "鹦鹉复制联动时以鹦鹉本人判断第 8 名条件；上帝借用时以共生者判断。联动只读取初始名次积分，其他技能加减分与裁判调整仍独立结算。"
          }
        ],
        "revisionId": "animal-4-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前绑定一名玩家，自己非第 8 名时采用其初始名次积分；第 8 名出局时联动无效。",
        "after": "赛前绑定一名玩家，结算时采用其名次积分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前绑定一名玩家，自己非第 8 名时采用其初始名次积分；第 8 名出局时联动无效。",
            "after": "赛前绑定一名玩家，结算时采用其名次积分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "非第八名时采用目标名次积分",
            "after": "绑定一人，借用其名次分"
          }
        ],
        "revisionId": "animal-4-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局游戏中拥有技能「联动」。",
        "after": "赛前绑定一名玩家。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「联动」。每局比赛前可指定一名玩家进行关联绑定，赛前仍可正常声明。最终结算时，技能主体本人不是第 8 名出局才采用绑定玩家的初始名次积分，目标积分不变；若本人第 8 名出局，联动不生效，保留自身初始第 8 名积分。",
            "after": "赛前绑定一名玩家。结算时，你不是第 8 名则采用目标的初始名次积分，目标积分不变；你为第 8 名时联动无效，保留自身初始名次积分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "鹦鹉复制联动时以鹦鹉本人判断第 8 名条件；上帝借用时以共生者判断。联动只读取初始名次积分，其他技能加减分与裁判调整仍独立结算。",
            "after": "只采用目标的初始名次积分，其他技能分与裁判修正各自计算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制与上帝借用均按实际技能主体的最终名次判断第 8 名条件。\n联动产生的技能差值可被反弹，绑定目标的积分仍不变。"
          }
        ],
        "revisionId": "animal-4-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有2次「神灵瞭望」机会。招募阶段战斗开始前，可以私聊向裁判提问，裁判可向其如实透露告知下一轮对手当前详细阵容情况。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 2 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "神灵瞭望"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "鹿灵守护"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有2次「神灵瞭望」机会。招募阶段战斗开始前，可以私聊向裁判提问，裁判可向其如实透露告知下一轮对手当前详细阵容情况。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "知己知彼，判断对手强弱，规划上本卖血还是战力拉满。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-4-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版：小鹿重做：神灵瞭望改为联动，采用绑定目标的名次积分",
        "before": "每局拥有2次「神灵瞭望」机会。招募阶段战斗开始前，可以私聊向裁判提问，裁判可向其如实透露告知下一轮对手当前详细阵容情况。",
        "after": "本局游戏中拥有技能「联动」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 2 页",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "神灵瞭望",
            "after": "联动"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "每局拥有2次「神灵瞭望」机会。招募阶段战斗开始前，可以私聊向裁判提问，裁判可向其如实透露告知下一轮对手当前详细阵容情况。",
            "after": "本局游戏中拥有技能「联动」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "知己知彼，判断对手强弱，规划上本卖血还是战力拉满。",
            "after": "依附强者，顺风拿分。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-4-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "5": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "凤麒先生#5677",
      "names": [
        "凤麒先生#5677"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "乌龟交互说明整理",
        "before": "臭鼬覆盖作用于乌龟的积分时，先反转正负再按玄甲结算：原负分反转后，乌龟加一半、反弹主体加同额一半；原正分反转后乌龟免疫扣分，反弹主体仍扣一半。\n普通乌龟与鹦鹉复制的乌龟从开局生效；首局上帝借用仍从第 9 回合生效。",
        "after": "臭鼬「反弹」覆盖作用于你的积分时，先反转正负再按玄甲结算：原负分反转后，你加一半，该效果的施加者加同额的一半；原正分反转后，你免疫扣分，施加者仍扣一半。\n原生乌龟与通过鹦鹉「复制」取得本技能的玩家，从开局起生效；首局上帝「共生」借用本技能，仍从第 9 回合起生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "臭鼬覆盖作用于乌龟的积分时，先反转正负再按玄甲结算：原负分反转后，乌龟加一半、反弹主体加同额一半；原正分反转后乌龟免疫扣分，反弹主体仍扣一半。\n普通乌龟与鹦鹉复制的乌龟从开局生效；首局上帝借用仍从第 9 回合生效。",
            "after": "臭鼬「反弹」覆盖作用于你的积分时，先反转正负再按玄甲结算：原负分反转后，你加一半，该效果的施加者加同额的一半；原正分反转后，你免疫扣分，施加者仍扣一半。\n原生乌龟与通过鹦鹉「复制」取得本技能的玩家，从开局起生效；首局上帝「共生」借用本技能，仍从第 9 回合起生效。"
          }
        ],
        "revisionId": "animal-5-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。",
        "after": "本局游戏中拥有「玄甲」。所有动物技能与联动产生的额外加分，作用于你时按一半计入；任何动物技能造成的扣分作用于你时均免疫，不产生负分。基础名次积分与裁判修正不受影响。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "长者教诲",
            "after": "玄甲"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "本局额外加分效果减半，并免疫所有技能造成的扣分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "额外加分减半，免疫扣分效果"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。",
            "after": "本局游戏中拥有「玄甲」。所有动物技能与联动产生的额外加分，作用于你时按一半计入；任何动物技能造成的扣分作用于你时均免疫，不产生负分。基础名次积分与裁判修正不受影响。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。"
          }
        ],
        "revisionId": "animal-5-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:29:33+08:00",
        "dateKind": "代码记录时间",
        "summary": "补充玄甲与反弹的结算顺序",
        "before": "若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫。",
        "after": "若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫，臭鼬仍按反转后的 −½ 计分。",
        "comparisonLabel": "登记说明",
        "sources": [
          {
            "label": "规则记录：d667b0d",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d667b0d01870a18bd681f7dacfcf8aed3ed28ac9",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "登记说明",
            "field": "note",
            "before": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。",
            "after": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫，臭鼬仍按反转后的 −½ 计分。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。"
          }
        ],
        "revisionId": "animal-5-commit-d667b0d01870a18bd681f7dacfcf8aed3ed28ac9",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "本局额外加分效果减半，并免疫所有技能造成的扣分。",
        "after": "额外加分减半，免疫动物技能扣分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "玄甲",
            "after": "玄甲回响"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "本局额外加分效果减半，并免疫所有技能造成的扣分。",
            "after": "额外加分减半，免疫动物技能扣分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "额外加分减半，免疫扣分效果",
            "after": "额外加分减半，免疫扣分"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有「玄甲」。所有动物技能与联动产生的额外加分，作用于你时按一半计入；任何动物技能造成的扣分作用于你时均免疫，不产生负分。基础名次积分与裁判修正不受影响。",
            "after": "本局游戏中拥有「玄甲回响」。所有动物技能与联动产生的额外加分，作用于你时按一半计入；任何动物技能造成的扣分作用于你时均免疫，不产生负分。基础名次积分与裁判修正不受影响。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫，臭鼬仍按反转后的 −½ 计分。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。",
            "after": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲回响结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫，臭鼬仍按反转后的 −½ 计分。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。"
          }
        ],
        "revisionId": "animal-5-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "额外加分减半，免疫动物技能扣分。",
        "after": "动物技能加分减半，动物技能扣分免疫。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "额外加分减半，免疫动物技能扣分。",
            "after": "动物技能加分减半，动物技能扣分免疫。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "额外加分减半，免疫扣分",
            "after": "玄甲护体，额外加分减半"
          }
        ],
        "revisionId": "animal-5-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局游戏中拥有「玄甲回响」。",
        "after": "进入对局自动生效。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有「玄甲回响」。所有动物技能与联动产生的额外加分，作用于你时按一半计入；任何动物技能造成的扣分作用于你时均免疫，不产生负分。基础名次积分与裁判修正不受影响。",
            "after": "进入对局自动生效。作用于你的动物技能额外加分减半，动物技能扣分免疫；基础名次积分与裁判修正不受影响。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "加分先按实际技能效果计算，再将作用于你的额外加分减半；扣分效果直接免疫。若臭鼬反弹覆盖到作用于乌龟的积分效果，先反转正负再按玄甲回响结算：原负分反转后的正分由乌龟减半，臭鼬获得同额一半；原正分反转后的负分由乌龟免疫，臭鼬仍按反转后的 −½ 计分。复制乌龟与上帝借用乌龟时，均按技能主体正常结算。",
            "after": "先计算实际技能分，再将加分减半；扣分不计入结算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "臭鼬覆盖作用于乌龟的积分时，先反转正负再按玄甲结算：原负分反转后，乌龟加一半、反弹主体加同额一半；原正分反转后乌龟免疫扣分，反弹主体仍扣一半。\n普通乌龟与鹦鹉复制的乌龟从开局生效；首局上帝借用仍从第 9 回合生效。"
          }
        ],
        "revisionId": "animal-5-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 2 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "长者教诲"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "寿星启迪"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "将糕手变成无礼遇选手，你就说限没限制吧。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-5-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 2、3 页",
            "url": "/assets/rules-history/0930.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局拥有1次「长者教诲」。比赛开始前指定一名玩家，在开局英雄选择阶段时由你来指挥该名玩家进行英雄选人。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-5-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "6": {
    "author": {
      "name": "唛唛唛朴#5320",
      "names": [
        "唛唛唛朴#5320"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "黄鼠狼交互说明整理",
        "before": "窃取产生的自己 +1 分与目标 −1 分分别处理免疫、玄甲和反弹；一侧变化不改写另一侧。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生黄鼠狼与鹦鹉复制黄鼠狼之间转换，仍不能连续指定同一人。",
        "after": "窃取产生的自己 +1 分与目标 −1 分，分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；一侧变化不改写另一侧。\n连续两局的目标限制按同一技能所有者与实际技能检查：在原生黄鼠狼与通过鹦鹉「复制」取得本技能之间转换，仍不能连续指定同一人。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "窃取产生的自己 +1 分与目标 −1 分分别处理免疫、玄甲和反弹；一侧变化不改写另一侧。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生黄鼠狼与鹦鹉复制黄鼠狼之间转换，仍不能连续指定同一人。",
            "after": "窃取产生的自己 +1 分与目标 −1 分，分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；一侧变化不改写另一侧。\n连续两局的目标限制按同一技能所有者与实际技能检查：在原生黄鼠狼与通过鹦鹉「复制」取得本技能之间转换，仍不能连续指定同一人。"
          }
        ],
        "revisionId": "animal-6-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。",
        "after": "每局拥有 1 次「窃取」。每局比赛结束后，可指定一名玩家窃取 1 分；连续两局不可指定同一名玩家。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "窃取",
            "after": "窃取"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "指定一名玩家窃取 1 分；连续两局不可选同一人。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "自己 +1，目标 −1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "局后申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。",
            "after": "每局拥有 1 次「窃取」。每局比赛结束后，可指定一名玩家窃取 1 分；连续两局不可指定同一名玩家。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "更新说明明确：偷分效果为自己 +1 分、目标 −1 分。"
          }
        ],
        "revisionId": "animal-6-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "指定一名玩家窃取 1 分；连续两局不可选同一人。",
        "after": "局后指定一名玩家，自己 +1 分、目标 −1 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "指定一名玩家窃取 1 分；连续两局不可选同一人。",
            "after": "局后指定一名玩家，自己 +1 分、目标 −1 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "自己 +1，目标 −1",
            "after": "偷他一分，自己加一分"
          }
        ],
        "revisionId": "animal-6-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T02:08:03+08:00",
        "dateKind": "代码记录时间",
        "summary": "调整猫头鹰、小猫和黄鼠狼卡片文案",
        "before": "偷他一分，自己加一分",
        "after": "小偷小摸，一分到手。",
        "comparisonLabel": "核心介绍",
        "sources": [
          {
            "label": "规则记录：5b30f9d",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "偷他一分，自己加一分",
            "after": "小偷小摸，一分到手。"
          }
        ],
        "revisionId": "animal-6-commit-5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每局拥有 1 次「窃取」。",
        "after": "每局局后可发动 1 次「窃取」：指定一名玩家，自己 +1 分、目标 −1 分。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有 1 次「窃取」。每局比赛结束后，可指定一名玩家窃取 1 分；连续两局不可指定同一名玩家。",
            "after": "每局局后可发动 1 次「窃取」：指定一名玩家，自己 +1 分、目标 −1 分。连续两局不能指定同一人。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "更新说明明确：偷分效果为自己 +1 分、目标 −1 分。",
            "after": "积分结算前申报，由裁判确认。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "窃取产生的自己 +1 分与目标 −1 分分别处理免疫、玄甲和反弹；一侧变化不改写另一侧。\n连续两局的目标限制按同一技能所有者与实际技能检查：原生黄鼠狼与鹦鹉复制黄鼠狼之间转换，仍不能连续指定同一人。"
          }
        ],
        "revisionId": "animal-6-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 2 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "窃取"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "釜底抽薪"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "躺赢潜力，战略偷分。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-6-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 3 页",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局拥有1次「窃取」。每局比赛结束后，可指定一名玩家窃取1分，连续两局不可指定同一名玩家。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-6-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "7": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "鹦鹉交互说明整理",
        "before": "复制小鹿或鼠鼠时，按鹦鹉的最终名次判断：鹦鹉第 8 名出局则联动或整项互换无效。\n复制鼠鼠并与有效原生鼠鼠选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取其他技能与裁判修正后的最终得分，同一双方不重复平均或领取苦命鸳鸯奖励。\n复制巨型后遵循相同免疫规则；复制技能的具体交互见对应动物补充说明。\n上帝借用复制时可复制共生者本人的原动物，但仍不能复制鹦鹉。",
        "after": "复制小鹿「联动」或鼠鼠「偷梁换柱」时，按复制者的最终名次判断：复制者第 8 名出局，联动或整项互换均无效。\n复制鼠鼠「偷梁换柱」并与有效原生技能选择同一目标时，目标仅按原生鼠鼠「偷梁换柱」互换结算；复制者仍采用目标的初始名次积分。\n复制鸳鸯「连锁」时，以复制者为绑定主体。各绑定均读取双方其他技能与裁判修正后的最终得分；同一双方不重复平均，也不重复领取该技能的第 7、8 名奖励。\n复制熊「巨型」后，遵循相同的免疫规则；其他复制技能的交互规则，沿用被复制动物的说明。\n上帝「共生」借用复制时，可复制共生者本人的原动物，但仍不能复制鹦鹉。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "复制小鹿或鼠鼠时，按鹦鹉的最终名次判断：鹦鹉第 8 名出局则联动或整项互换无效。\n复制鼠鼠并与有效原生鼠鼠选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取其他技能与裁判修正后的最终得分，同一双方不重复平均或领取苦命鸳鸯奖励。\n复制巨型后遵循相同免疫规则；复制技能的具体交互见对应动物补充说明。\n上帝借用复制时可复制共生者本人的原动物，但仍不能复制鹦鹉。",
            "after": "复制小鹿「联动」或鼠鼠「偷梁换柱」时，按复制者的最终名次判断：复制者第 8 名出局，联动或整项互换均无效。\n复制鼠鼠「偷梁换柱」并与有效原生技能选择同一目标时，目标仅按原生鼠鼠「偷梁换柱」互换结算；复制者仍采用目标的初始名次积分。\n复制鸳鸯「连锁」时，以复制者为绑定主体。各绑定均读取双方其他技能与裁判修正后的最终得分；同一双方不重复平均，也不重复领取该技能的第 7、8 名奖励。\n复制熊「巨型」后，遵循相同的免疫规则；其他复制技能的交互规则，沿用被复制动物的说明。\n上帝「共生」借用复制时，可复制共生者本人的原动物，但仍不能复制鹦鹉。"
          }
        ],
        "revisionId": "animal-7-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
        "after": "每局拥有 1 次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "复制",
            "after": "复制"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前选择复制对象，批准后按该技能的时机、目标限制与次数发动。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "复制另一玩家的技能"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报复制"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
            "after": "每局拥有 1 次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "不能复制自己或鹦鹉。复制经裁判批准后，再申报所复制技能的目标；继承该技能的发动时机、限次与连续两局目标限制。复制小鹿时，联动要求鹦鹉本人最终不是第 8 名；第 8 名出局时联动无效，保留自身初始第 8 名积分。复制鼠鼠时，同样按鹦鹉本人的最终名次判定；鹦鹉第 8 名出局则整项互换无效，双方保留各自初始名次积分。若与有效原生鼠鼠换同一人，目标只按原生鼠鼠结算，鹦鹉自身仍采用目标初始名次积分；原生鼠鼠第 8 名或未获批准时不占此优先级。"
          }
        ],
        "revisionId": "animal-7-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "赛前选择复制对象，批准后按该技能的时机、目标限制与次数发动。",
        "after": "赛前指定另一名玩家，复制其角色技能。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前选择复制对象，批准后按该技能的时机、目标限制与次数发动。",
            "after": "赛前指定另一名玩家，复制其角色技能。"
          }
        ],
        "revisionId": "animal-7-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前指定另一名玩家，复制其角色技能。",
        "after": "赛前指定一名玩家，复制其角色技能。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前指定另一名玩家，复制其角色技能。",
            "after": "赛前指定一名玩家，复制其角色技能。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "复制另一玩家的技能",
            "after": "复制一项技能，改写战局"
          }
        ],
        "revisionId": "animal-7-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每局拥有 1 次「复制」。",
        "after": "每局赛前指定一名其他玩家，复制其角色技能，限 1 次；不能复制自己或鹦鹉。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有 1 次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
            "after": "每局赛前指定一名其他玩家，复制其角色技能，限 1 次；不能复制自己或鹦鹉。复制获批后，按所复制技能的时机申报或生效，沿用其限次、目标限制与登记要求。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "不能复制自己或鹦鹉。复制经裁判批准后，再申报所复制技能的目标；继承该技能的发动时机、限次与连续两局目标限制。复制小鹿时，联动要求鹦鹉本人最终不是第 8 名；第 8 名出局时联动无效，保留自身初始第 8 名积分。复制鼠鼠时，同样按鹦鹉本人的最终名次判定；鹦鹉第 8 名出局则整项互换无效，双方保留各自初始名次积分。若与有效原生鼠鼠换同一人，目标只按原生鼠鼠结算，鹦鹉自身仍采用目标初始名次积分；原生鼠鼠第 8 名或未获批准时不占此优先级。",
            "after": "复制的是角色技能，技能中的“自己”指复制者。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "复制小鹿或鼠鼠时，按鹦鹉的最终名次判断：鹦鹉第 8 名出局则联动或整项互换无效。\n复制鼠鼠并与有效原生鼠鼠选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取初始名次积分，同一双方不重复平均或领取苦命鸳鸯奖励。\n复制巨型后遵循相同免疫规则；复制技能的具体交互见对应动物补充说明。\n上帝借用复制时可复制共生者本人的原动物，但仍不能复制鹦鹉。"
          }
        ],
        "revisionId": "animal-7-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T22:13:01+08:00",
        "dateKind": "代码记录时间",
        "summary": "鹦鹉复制动物公开，声明遵循对应技能可见范围",
        "before": "复制的是角色技能，技能中的“自己”指复制者。",
        "after": "复制动物公开，具体声明沿用对应动物的可见范围；技能中的“自己”指复制者。",
        "comparisonLabel": "登记说明",
        "sources": [
          {
            "label": "规则记录：2c0567b",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2c0567b9b51584b47cd67ffadd17ebe8aeef34c4",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "登记说明",
            "field": "note",
            "before": "复制的是角色技能，技能中的“自己”指复制者。",
            "after": "复制动物公开，具体声明沿用对应动物的可见范围；技能中的“自己”指复制者。"
          }
        ],
        "revisionId": "animal-7-commit-2c0567b9b51584b47cd67ffadd17ebe8aeef34c4",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2c0567b9b51584b47cd67ffadd17ebe8aeef34c4"
        }
      },
      {
        "version": "1013",
        "date": null,
        "dateKind": "应用时间待确认",
        "summary": "同步 1013 新动物的交互说明",
        "before": "\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取初始名次积分，同一双方不重复平均或领取苦命鸳鸯奖励。",
        "after": "\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取其他技能与裁判修正后的最终得分，同一双方不重复平均或领取苦命鸳鸯奖励。",
        "comparisonLabel": "动物交互",
        "sources": [],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "复制小鹿或鼠鼠时，按鹦鹉的最终名次判断：鹦鹉第 8 名出局则联动或整项互换无效。\n复制鼠鼠并与有效原生鼠鼠选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取初始名次积分，同一双方不重复平均或领取苦命鸳鸯奖励。\n复制巨型后遵循相同免疫规则；复制技能的具体交互见对应动物补充说明。\n上帝借用复制时可复制共生者本人的原动物，但仍不能复制鹦鹉。",
            "after": "复制小鹿或鼠鼠时，按鹦鹉的最终名次判断：鹦鹉第 8 名出局则联动或整项互换无效。\n复制鼠鼠并与有效原生鼠鼠选择同一目标时，目标仅按原生鼠鼠互换结算，鹦鹉仍采用目标的初始名次积分。\n复制鸳鸯的绑定以鹦鹉为主体；各绑定均读取其他技能与裁判修正后的最终得分，同一双方不重复平均或领取苦命鸳鸯奖励。\n复制巨型后遵循相同免疫规则；复制技能的具体交互见对应动物补充说明。\n上帝借用复制时可复制共生者本人的原动物，但仍不能复制鹦鹉。"
          }
        ],
        "revisionId": "animal-7-rules-1013",
        "revisionAuthor": {
          "name": "待确认",
          "names": [],
          "status": "pending",
          "kind": "unknown",
          "label": "修订作者",
          "description": "现有修订资料未保留可核实的作者署名，可通过反馈补充。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 2、3 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=2",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "复制"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "模仿研习"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "灵活偷取别人的专属能力，打乱战局。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-7-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 3 页",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局拥有1次「复制」。在比赛开始前，指定另一名玩家，复制他的角色技能。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-7-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "8": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "小猫交互说明整理",
        "before": "巨型保护者不受禁升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为必须升级酒馆，其他玩家仍不得升级；偶数层恢复原限制。",
        "after": "受熊「巨型」保护的选手不受禁升限制。\n臭鼬「反弹」按每名作用人独立处理：奇数层使受保护者改为必须升级酒馆，其他玩家仍不得升级；偶数层恢复原限制。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "巨型保护者不受禁升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为必须升级酒馆，其他玩家仍不得升级；偶数层恢复原限制。",
            "after": "受熊「巨型」保护的选手不受禁升限制。\n臭鼬「反弹」按每名作用人独立处理：奇数层使受保护者改为必须升级酒馆，其他玩家仍不得升级；偶数层恢复原限制。"
          }
        ],
        "revisionId": "animal-8-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）",
        "after": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含技能主体本人。每局拥有 2 次「禁升」机会；每次发动独立记录对应生效回合。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "爱抚指令",
            "after": "禁升"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "提前申报后，指定回合全场不能升级酒馆，包含自己；每局最多两次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "全场禁止升本（包含自己）"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "战斗中提前1回合发动"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）",
            "after": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含技能主体本人。每局拥有 2 次「禁升」机会；每次发动独立记录对应生效回合。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "申报回合与生效回合相差 1；裁判确认生效回合后，按当回合所有玩家的实际操作核对。技能不指定单独目标。"
          }
        ],
        "revisionId": "animal-8-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "提前申报后，指定回合全场不能升级酒馆，包含自己；每局最多两次。",
        "after": "下一回合招募阶段全场不得升级酒馆（含自己），每局 2 次。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "提前申报后，指定回合全场不能升级酒馆，包含自己；每局最多两次。",
            "after": "下一回合招募阶段全场不得升级酒馆（含自己），每局 2 次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "全场禁止升本（包含自己）",
            "after": "全场禁止升级酒馆（含自己）"
          }
        ],
        "revisionId": "animal-8-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "下一回合招募阶段全场不得升级酒馆（含自己），每局 2 次。",
        "after": "下一回合全场不能升级酒馆，包括自己。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "下一回合招募阶段全场不得升级酒馆（含自己），每局 2 次。",
            "after": "下一回合全场不能升级酒馆，包括自己。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "全场禁止升级酒馆（含自己）",
            "after": "猫令一下，全场禁升本"
          }
        ],
        "revisionId": "animal-8-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T02:08:03+08:00",
        "dateKind": "代码记录时间",
        "summary": "调整猫头鹰、小猫和黄鼠狼卡片文案",
        "before": "猫令一下，全场禁升本",
        "after": "猫爪一挥，全场禁升本",
        "comparisonLabel": "核心介绍",
        "sources": [
          {
            "label": "规则记录：5b30f9d",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "猫令一下，全场禁升本",
            "after": "猫爪一挥，全场禁升本"
          }
        ],
        "revisionId": "animal-8-commit-5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含技能主体本人。",
        "after": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含自己。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含技能主体本人。每局拥有 2 次「禁升」机会；每次发动独立记录对应生效回合。",
            "after": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含自己。每局限 2 次，每次单独记录生效回合。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "申报回合与生效回合相差 1；裁判确认生效回合后，按当回合所有玩家的实际操作核对。技能不指定单独目标。",
            "after": "申报回合与生效回合相差 1，不指定单独目标；由裁判核对实际操作。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "巨型保护者不受禁升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为必须升级酒馆，其他玩家仍不得升级；偶数层恢复原限制。"
          }
        ],
        "revisionId": "animal-8-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 3 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "爱抚指令"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "猫中女王"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "强大的扰乱布阵能力，干扰回合。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-8-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 3 页",
            "url": "/assets/rules-history/0930.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局拥有1次「爱抚指令」。在每局游戏准备发动该技能前的前一回合战斗阶段使用，秘密告知裁判准备发动的目标玩家，该玩家将在下一回合招募阶段开始时必须将所有金币花在当前第一个酒馆面板上，且当回合禁用黑暗之赐，倘若金币没有花完禁止刷新，直接跳过购买阶段，但可以上怪布阵。（第10回合后无法使用该能力）"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-8-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "9": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "兔子交互说明整理",
        "before": "巨型保护者不受必升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为不得升级酒馆，其他玩家仍必须升级；偶数层恢复原限制。",
        "after": "受熊「巨型」保护的选手不受必升限制。\n臭鼬「反弹」按每名作用人独立处理：奇数层使受保护者改为不得升级酒馆，其他玩家仍必须升级；偶数层恢复原限制。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "巨型保护者不受必升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为不得升级酒馆，其他玩家仍必须升级；偶数层恢复原限制。",
            "after": "受熊「巨型」保护的选手不受必升限制。\n臭鼬「反弹」按每名作用人独立处理：奇数层使受保护者改为不得升级酒馆，其他玩家仍必须升级；偶数层恢复原限制。"
          }
        ],
        "revisionId": "animal-9-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）",
        "after": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含技能主体本人。每局拥有 2 次「必升」机会；若任一玩家无法凑足升级所需金币，由裁判记录该次发动未满足条件。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "卖萌",
            "after": "必升"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "提前申报后，指定回合全场必须升级酒馆，包含自己；每局最多两次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "全场必须升本（包含自己）"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "战斗中提前1回合发动"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）",
            "after": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含技能主体本人。每局拥有 2 次「必升」机会；若任一玩家无法凑足升级所需金币，由裁判记录该次发动未满足条件。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "申报回合与生效回合相差 1；全场金币与操作由裁判核对。技能不指定单独目标。"
          }
        ],
        "revisionId": "animal-9-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "提前申报后，指定回合全场必须升级酒馆，包含自己；每局最多两次。",
        "after": "下一回合招募阶段全场必须升级酒馆（含自己），每局 2 次。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "提前申报后，指定回合全场必须升级酒馆，包含自己；每局最多两次。",
            "after": "下一回合招募阶段全场必须升级酒馆（含自己），每局 2 次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "全场必须升本（包含自己）",
            "after": "全场必须升级酒馆（含自己）"
          }
        ],
        "revisionId": "animal-9-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "下一回合招募阶段全场必须升级酒馆（含自己），每局 2 次。",
        "after": "下一回合全场必须升级酒馆，包括自己。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "下一回合招募阶段全场必须升级酒馆（含自己），每局 2 次。",
            "after": "下一回合全场必须升级酒馆，包括自己。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "全场必须升级酒馆（含自己）",
            "after": "兔耳一竖，全场升本"
          }
        ],
        "revisionId": "animal-9-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含技能主体本人。",
        "after": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含自己。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每次发动前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含技能主体本人。每局拥有 2 次「必升」机会；若任一玩家无法凑足升级所需金币，由裁判记录该次发动未满足条件。",
            "after": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含自己。每局限 2 次，每次单独记录生效回合。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "申报回合与生效回合相差 1；全场金币与操作由裁判核对。技能不指定单独目标。",
            "after": "申报回合与生效回合相差 1，不指定单独目标。无法升级者可上传截图，由裁判逐人核验；其他玩家仍须按要求执行。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "巨型保护者不受必升限制。\n反弹按每名作用人独立处理：奇数层使受保护者改为不得升级酒馆，其他玩家仍必须升级；偶数层恢复原限制。"
          }
        ],
        "revisionId": "animal-9-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 3 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=3",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "卖萌"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "萌动人心"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "打乱节奏，灵活布局。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-9-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版",
        "before": "",
        "after": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 4 页",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "archive",
        "diffs": [
          {
            "field": "rules",
            "label": "完整规则（沿用）",
            "before": "",
            "after": "每局游戏中拥有一次「卖萌」机会。在每局游戏中可在准备发动该技能的前一回合战斗阶段使用，秘密告知裁判准备下回合发动技能，发动技能后你的下一名对手必须在打你的该回合轮次上本。（该名玩家必须拥有能上本的金币，场上卖怪或者法术提供凑足也算，如果均无法达到上本金币条件，则视为该技能失效，浪费了本局技能机会，第10回合后无法使用该能力）"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-9-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "10": {
    "author": {
      "name": "唛唛唛朴#5320",
      "names": [
        "唛唛唛朴#5320"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "狐狸交互说明整理",
        "before": "实际对手受奇数层反弹保护时，改为限制发动魅惑者本人最多上 6 个随从；偶数层恢复原目标。\n巨型保护者不受魅惑限制。",
        "after": "实际对手受到奇数层臭鼬「反弹」保护时，改为限制发动魅惑者本人最多上 6 个随从；偶数层恢复原目标。\n受熊「巨型」保护的选手不受魅惑限制。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "实际对手受奇数层反弹保护时，改为限制发动魅惑者本人最多上 6 个随从；偶数层恢复原目标。\n巨型保护者不受魅惑限制。",
            "after": "实际对手受到奇数层臭鼬「反弹」保护时，改为限制发动魅惑者本人最多上 6 个随从；偶数层恢复原目标。\n受熊「巨型」保护的选手不受魅惑限制。"
          }
        ],
        "revisionId": "animal-10-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「魅惑」，每局比赛前可指定一名玩家进行魅惑，对位时，被魅惑的对象最多只能上6个怪。",
        "after": "每次发动前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。对手可在裁判确认后确定；每局最多发动 3 次，每次独立对应下一回合。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "魅惑",
            "after": "魅惑"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "提前申报；下一回合实际对手最多上 6 个随从，每局最多三次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "下回合对手最多上 6 个随从"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "战斗中提前1回合发动"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「魅惑」，每局比赛前可指定一名玩家进行魅惑，对位时，被魅惑的对象最多只能上6个怪。",
            "after": "每次发动前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。对手可在裁判确认后确定；每局最多发动 3 次，每次独立对应下一回合。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "申报回合与生效回合相差 1；无需提前锁定具体玩家，裁判按下一回合实际对位核对。"
          }
        ],
        "revisionId": "animal-10-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "提前申报；下一回合实际对手最多上 6 个随从，每局最多三次。",
        "after": "下一回合实际对手最多上 6 个随从，每局 3 次。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "提前申报；下一回合实际对手最多上 6 个随从，每局最多三次。",
            "after": "下一回合实际对手最多上 6 个随从，每局 3 次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "下回合对手最多上 6 个随从",
            "after": "下回合实际对手最多上 6 个随从"
          }
        ],
        "revisionId": "animal-10-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "下一回合实际对手最多上 6 个随从，每局 3 次。",
        "after": "下一回合实际对手最多上 6 个随从。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "下一回合实际对手最多上 6 个随从，每局 3 次。",
            "after": "下一回合实际对手最多上 6 个随从。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "下回合实际对手最多上 6 个随从",
            "after": "魅惑对手，最多上六只"
          }
        ],
        "revisionId": "animal-10-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "每次发动前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。",
        "after": "在前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "每次发动前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。对手可在裁判确认后确定；每局最多发动 3 次，每次独立对应下一回合。",
            "after": "在前一回合的战斗阶段申报「魅惑」，下一回合与你对战的实际对手最多只能上 6 个随从。每局限 3 次，每次单独对应下一回合。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "申报回合与生效回合相差 1；无需提前锁定具体玩家，裁判按下一回合实际对位核对。",
            "after": "无需提前锁定玩家，由裁判按下一回合实际对位确认目标并核对执行。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "实际对手受奇数层反弹保护时，改为限制发动魅惑者本人最多上 6 个随从；偶数层恢复原目标。\n巨型保护者不受魅惑限制。"
          }
        ],
        "revisionId": "animal-10-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "initial",
        "version": "0927",
        "date": "2026-09-27",
        "dateKind": "用户确认的手册日期",
        "summary": "宗师初版手册新增",
        "before": "",
        "after": "本局游戏中拥有技能「借势」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "宗师初版手册原始 PDF · 第 4 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/initial-undated.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "借势"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "狐假虎威"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「借势」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "依附强者，顺风蹭分。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "每局开局随机抽取身份，整局固定，所有人公开身份。首局由抽签 1 号玩家进行 BAN/PICK 2 名动物角色；后续由每局积分排名垫底玩家 BAN 选 2 名动物角色（10 BAN 2）。"
          }
        ],
        "revisionId": "animal-10-pdf-initial",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版：狐狸重做：借势改为魅惑，被魅惑对手最多上场 6 个随从",
        "before": "本局游戏中拥有技能「借势」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
        "after": "本局游戏中拥有技能「魅惑」，每局比赛前可指定一名玩家进行魅惑，对位时，被魅惑的对象最多只能上6个怪。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 4 页",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "借势",
            "after": "魅惑"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "狐假虎威",
            "after": "至高魅魔"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "本局游戏中拥有技能「借势」，每局比赛前可指定一名玩家进行关联绑定，本局游戏结束时获得和他相同的名次积分。",
            "after": "本局游戏中拥有技能「魅惑」，每局比赛前可指定一名玩家进行魅惑，对位时，被魅惑的对象最多只能上6个怪。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "依附强者，顺风蹭分。",
            "after": "压降对手战力，掌握先手机会。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-10-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐初版及 0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "11": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "熊交互说明整理",
        "before": "河豚反弹结算时，熊不受存活者倒序影响并直接列为第 1 名。\n鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取、臭鼬反弹等不能选择受巨型保护的玩家为作用目标，熊猫的积分变化也免疫。\n鹦鹉仍可选择熊来复制巨型；猴子可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇按指定回合真实名次记录熊时，保留毒液命中事实，但不产生技能分。\n上帝借用巨型按共生生效时点保护共生者，此前已发生的效果不追溯。",
        "after": "河豚「毒液飞溅」爆炸时，巨型使受保护者免疫爆炸并幸存；有多名幸存者时继续比赛，按后续实际名次结算，不直接列为第 1 名。\n鸳鸯「连锁」、蜘蛛「投毒」、黄鼠狼「窃取」、臭鼬「反弹」等不能选择受巨型保护的玩家为作用目标；熊猫「团宠」造成的积分变化也会被免疫。\n鹦鹉「复制」仍可选择熊取得巨型；猴子「火眼金睛」可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇「毒液」按指定回合的真实名次命中熊时，保留命中事实，但不产生技能分。\n上帝「共生」借用巨型时，按该技能的生效时点保护共生者，此前已经发生的效果不追溯。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "河豚反弹结算时，熊不受存活者倒序影响并直接列为第 1 名。\n鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取、臭鼬反弹等不能选择受巨型保护的玩家为作用目标，熊猫的积分变化也免疫。\n鹦鹉仍可选择熊来复制巨型；猴子可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇按指定回合真实名次记录熊时，保留毒液命中事实，但不产生技能分。\n上帝借用巨型按共生生效时点保护共生者，此前已发生的效果不追溯。",
            "after": "河豚「毒液飞溅」爆炸时，巨型使受保护者免疫爆炸并幸存；有多名幸存者时继续比赛，按后续实际名次结算，不直接列为第 1 名。\n鸳鸯「连锁」、蜘蛛「投毒」、黄鼠狼「窃取」、臭鼬「反弹」等不能选择受巨型保护的玩家为作用目标；熊猫「团宠」造成的积分变化也会被免疫。\n鹦鹉「复制」仍可选择熊取得巨型；猴子「火眼金睛」可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇「毒液」按指定回合的真实名次命中熊时，保留命中事实，但不产生技能分。\n上帝「共生」借用巨型时，按该技能的生效时点保护共生者，此前已经发生的效果不追溯。"
          }
        ],
        "revisionId": "animal-11-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「巨型」，本局比赛免疫所有技能效果。",
        "after": "本局游戏中拥有技能「巨型」，免疫所有作用于自己的技能效果，不能被选为鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取等技能的作用目标。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "巨型",
            "after": "巨型"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "免疫全部技能效果，无法被选为技能作用目标。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "免疫全部技能效果"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「巨型」，本局比赛免疫所有技能效果。",
            "after": "本局游戏中拥有技能「巨型」，免疫所有作用于自己的技能效果，不能被选为鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取等技能的作用目标。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "免疫场内限制、增益及减益，包括熊猫的积分变化；鹦鹉复制巨型后遵循相同规则。上帝借用时按共生生效回合保护共生者。复制动物、名次竞猜与真实战斗记录仍可选择熊。"
          }
        ],
        "revisionId": "animal-11-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T18:47:14+08:00",
        "dateKind": "代码记录时间",
        "summary": "1011 熊规则更新",
        "before": "免疫全部技能效果，无法被选为技能作用目标。",
        "after": "免疫全部技能效果，不能被其他技能选为效果目标；蝮蛇毒液按名次如实补录时不在此限。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：d76e896",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d76e896dab99112618309d54457c1a279185ef0e",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "免疫全部技能效果，无法被选为技能作用目标。",
            "after": "免疫全部技能效果，不能被其他技能选为效果目标；蝮蛇毒液按名次如实补录时不在此限。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "免疫场内限制、增益及减益，包括熊猫的积分变化；鹦鹉复制巨型后遵循相同规则。上帝借用时按共生生效回合保护共生者。复制动物、名次竞猜与真实战斗记录仍可选择熊。",
            "after": "免疫场内限制、增益及减益，包括熊猫的积分变化；鹦鹉复制巨型后遵循相同规则。上帝借用时按共生生效回合保护共生者。复制动物、名次竞猜与真实战斗记录仍可选择熊；蝮蛇毒液按指定回合当时的真实名次补录事实，也会如实记录熊，只是本次毒液不产生分数变化。"
          }
        ],
        "revisionId": "animal-11-commit-d76e896dab99112618309d54457c1a279185ef0e",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d76e896dab99112618309d54457c1a279185ef0e"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "免疫全部技能效果，不能被其他技能选为效果目标；蝮蛇毒液按名次如实补录时不在此限。",
        "after": "免疫动物技能，也不能成为技能效果目标。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "免疫全部技能效果，不能被其他技能选为效果目标；蝮蛇毒液按名次如实补录时不在此限。",
            "after": "免疫动物技能，也不能成为技能效果目标。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "免疫全部技能效果",
            "after": "熊不可撼动，技能全免疫"
          }
        ],
        "revisionId": "animal-11-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局游戏中拥有技能「巨型」，免疫所有作用于自己的技能效果，不能被选为鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取等技能的作用目标。",
        "after": "进入对局自动生效。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「巨型」，免疫所有作用于自己的技能效果，不能被选为鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取等技能的作用目标。",
            "after": "进入对局自动生效。免疫所有作用于自己的动物技能，包括场内限制、技能加分和扣分；不能被选择为技能效果的作用目标。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "免疫场内限制、增益及减益，包括熊猫的积分变化；鹦鹉复制巨型后遵循相同规则。上帝借用时按共生生效回合保护共生者。复制动物、名次竞猜与真实战斗记录仍可选择熊；蝮蛇毒液按指定回合当时的真实名次补录事实，也会如实记录熊，只是本次毒液不产生分数变化。",
            "after": "免疫只阻止技能效果，不改变实际名次或真实战斗记录。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取、臭鼬反弹等不能选择受巨型保护的玩家为作用目标，熊猫的积分变化也免疫。\n鹦鹉仍可选择熊来复制巨型；猴子可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇按指定回合真实名次记录熊时，保留毒液命中事实，但不产生技能分。\n上帝借用巨型按共生生效时点保护共生者，此前已发生的效果不追溯。"
          }
        ],
        "revisionId": "animal-11-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "version": "1013",
        "date": null,
        "dateKind": "应用时间待确认",
        "summary": "同步 1013 新动物的交互说明",
        "before": "免疫只阻止技能效果，不改变实际名次或真实战斗记录。",
        "after": "免疫只影响技能效果，真实战斗记录仍如实登记。",
        "comparisonLabel": "登记说明",
        "sources": [],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "登记说明",
            "field": "note",
            "before": "免疫只阻止技能效果，不改变实际名次或真实战斗记录。",
            "after": "免疫只影响技能效果，真实战斗记录仍如实登记。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取、臭鼬反弹等不能选择受巨型保护的玩家为作用目标，熊猫的积分变化也免疫。\n鹦鹉仍可选择熊来复制巨型；猴子可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇按指定回合真实名次记录熊时，保留毒液命中事实，但不产生技能分。\n上帝借用巨型按共生生效时点保护共生者，此前已发生的效果不追溯。",
            "after": "河豚反弹结算时，熊不受存活者倒序影响并直接列为第 1 名。\n鸳鸯绑定、蜘蛛投毒、黄鼠狼窃取、臭鼬反弹等不能选择受巨型保护的玩家为作用目标，熊猫的积分变化也免疫。\n鹦鹉仍可选择熊来复制巨型；猴子可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。\n蝮蛇按指定回合真实名次记录熊时，保留毒液命中事实，但不产生技能分。\n上帝借用巨型按共生生效时点保护共生者，此前已发生的效果不追溯。"
          }
        ],
        "revisionId": "animal-11-rules-1013",
        "revisionAuthor": {
          "name": "待确认",
          "names": [],
          "status": "pending",
          "kind": "unknown",
          "label": "修订作者",
          "description": "现有修订资料未保留可核实的作者署名，可通过反馈补充。",
          "sourceUrl": null
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增熊：巨型",
        "before": "",
        "after": "本局游戏中拥有技能「巨型」，本局比赛免疫所有技能效果。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 4 页",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "巨型"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "钢筋铁骨"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「巨型」，本局比赛免疫所有技能效果。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "无视干扰，稳定上分。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-11-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "12": {
    "author": {
      "name": "大白鼠233#5349",
      "names": [
        "大白鼠233#5349"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "臭鼬交互说明整理",
        "before": "同一作用人叠加反弹时，固定按臭鼬 → 复制反弹的鹦鹉 → 上帝逐层处理，偶数层恢复原效果。\n积分反转各层分别按本层反转后的一半计分，先前收益不随之后各层翻回；反弹派生分不递归触发新的反弹。\n场内反转初始每层 +0.5 分，后续每层反转会使先前场内收益改号，形成反噬；三层依次为 +0.5、−0.5、+0.5。\n各动物具体反转效果以“臭鼬反弹 · 逐动物规则表”为准。",
        "after": "同一作用人叠加反弹时，固定按原生臭鼬 → 鹦鹉「复制」取得的反弹 → 上帝「共生」借用的反弹，逐层处理；偶数层恢复原效果。\n积分反转各层分别按本层反转后的一半计分，先前收益不随之后各层翻回；反弹派生分不递归触发新的反弹。\n场内反转初始每层 +0.5 分，后续每层反转会使先前场内收益改号，形成反噬；三层依次为 +0.5、−0.5、+0.5。\n每种动物的具体反转方式，见其图鉴中的交互说明。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "同一作用人叠加反弹时，固定按臭鼬 → 复制反弹的鹦鹉 → 上帝逐层处理，偶数层恢复原效果。\n积分反转各层分别按本层反转后的一半计分，先前收益不随之后各层翻回；反弹派生分不递归触发新的反弹。\n场内反转初始每层 +0.5 分，后续每层反转会使先前场内收益改号，形成反噬；三层依次为 +0.5、−0.5、+0.5。\n各动物具体反转效果以“臭鼬反弹 · 逐动物规则表”为准。",
            "after": "同一作用人叠加反弹时，固定按原生臭鼬 → 鹦鹉「复制」取得的反弹 → 上帝「共生」借用的反弹，逐层处理；偶数层恢复原效果。\n积分反转各层分别按本层反转后的一半计分，先前收益不随之后各层翻回；反弹派生分不递归触发新的反弹。\n场内反转初始每层 +0.5 分，后续每层反转会使先前场内收益改号，形成反噬；三层依次为 +0.5、−0.5、+0.5。\n每种动物的具体反转方式，见其图鉴中的交互说明。"
          }
        ],
        "revisionId": "animal-12-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「反甲」，本局游戏让你扣分≥10分的玩家均-1分。",
        "after": "赛前指定一名玩家，可选择自己，赋予本局「反弹」。动物技能积分变化逐条反向：加分变扣分，扣分变加分；指定场内效果反转。给自己时仅反转效果；给他人时，每条有效积分反转，技能主体获得反转后积分变化的一半，反转为正分就加分、反转为负分就扣分；每次有效场内反转则 +0.5 分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "反甲",
            "after": "反弹"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前给一人反弹：技能分反向，指定场内效果回到发动者；给他人时分享反转收益。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "反转积分与指定场内效果"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「反甲」，本局游戏让你扣分≥10分的玩家均-1分。",
            "after": "赛前指定一名玩家，可选择自己，赋予本局「反弹」。动物技能积分变化逐条反向：加分变扣分，扣分变加分；指定场内效果反转。给自己时仅反转效果；给他人时，每条有效积分反转，技能主体获得反转后积分变化的一半，反转为正分就加分、反转为负分就扣分；每次有效场内反转则 +0.5 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "初始名次积分、裁判调整、0 分和被免疫的效果不参与反弹。给自己时无额外积分；具体顺序与各动物交互以角色图鉴中的规则表为准。"
          }
        ],
        "revisionId": "animal-12-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前给一人反弹：技能分反向，指定场内效果回到发动者；给他人时分享反转收益。",
        "after": "赛前给一人反弹：技能分反向，给他人时分享反转收益。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前给一人反弹：技能分反向，指定场内效果回到发动者；给他人时分享反转收益。",
            "after": "赛前给一人反弹：技能分反向，给他人时分享反转收益。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "反转积分与指定场内效果",
            "after": "反弹技能，收益共享"
          }
        ],
        "revisionId": "animal-12-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "动物技能积分变化逐条反向：加分变扣分，扣分变加分；指定场内效果反转。",
        "after": "动物技能积分逐条反向：加分变扣分，扣分变加分；指定场内效果反转。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前指定一名玩家，可选择自己，赋予本局「反弹」。动物技能积分变化逐条反向：加分变扣分，扣分变加分；指定场内效果反转。给自己时仅反转效果；给他人时，每条有效积分反转，技能主体获得反转后积分变化的一半，反转为正分就加分、反转为负分就扣分；每次有效场内反转则 +0.5 分。",
            "after": "赛前指定一名玩家，可选择自己，赋予本局「反弹」。动物技能积分逐条反向：加分变扣分，扣分变加分；指定场内效果反转。给自己时仅反转效果；给他人时，每条有效积分反转，自己获得反转后积分变化的一半，反转为正分就加分、反转为负分就扣分；每次有效场内反转则 +0.5 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "初始名次积分、裁判调整、0 分和被免疫的效果不参与反弹。给自己时无额外积分；具体顺序与各动物交互以角色图鉴中的规则表为准。",
            "after": "基础名次积分、裁判修正、0 分和被免疫的效果不参与反弹。给自己时无额外积分。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "同一作用人叠加反弹时，固定按臭鼬 → 复制反弹的鹦鹉 → 上帝逐层处理，偶数层恢复原效果。\n积分反转各层分别按本层反转后的一半计分，先前收益不随之后各层翻回；反弹派生分不递归触发新的反弹。\n场内反转初始每层 +0.5 分，后续每层反转会使先前场内收益改号，形成反噬；三层依次为 +0.5、−0.5、+0.5。\n各动物具体反转效果以“臭鼬反弹 · 逐动物规则表”为准。"
          }
        ],
        "revisionId": "animal-12-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增臭鼬：反甲",
        "before": "",
        "after": "本局游戏中拥有技能「反甲」，本局游戏让你扣分≥10分的玩家均-1分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 4、5 页",
            "url": "/assets/rules-history/0930.pdf#page=4",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "反甲"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "一身反骨"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「反甲」，本局游戏让你扣分≥10分的玩家均-1分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "防御性拉满，增加回合空间。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          },
          {
            "field": "historicalCaveat",
            "label": "原稿用词说明",
            "before": "",
            "after": "正文原文为“让你扣分≥10分”；这里保留原文，不据此推定为单回合10点伤害。"
          }
        ],
        "revisionId": "animal-12-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "13": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "蝮蛇交互说明整理",
        "before": "按真实名次命中巨型保护者时仍保留记录，但不产生分数变化。\n命中自己时原始技能分已为 +2 分；如再受到反弹保护，则按这个 +2 分继续逐层反转。",
        "after": "按真实名次命中受熊「巨型」保护的选手时，仍保留命中记录，但不产生分数变化。\n命中自己时，原始技能分已经是 +2 分；如再受到臭鼬「反弹」保护，就按这笔 +2 分继续逐层反转。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "按真实名次命中巨型保护者时仍保留记录，但不产生分数变化。\n命中自己时原始技能分已为 +2 分；如再受到反弹保护，则按这个 +2 分继续逐层反转。",
            "after": "按真实名次命中受熊「巨型」保护的选手时，仍保留命中记录，但不产生分数变化。\n命中自己时，原始技能分已经是 +2 分；如再受到臭鼬「反弹」保护，就按这笔 +2 分继续逐层反转。"
          }
        ],
        "revisionId": "animal-13-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「毒液」，开局选中2个数字，分别决定第X回合排名第X的玩家结束时扣2分。",
        "after": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分反转为 +2 分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "毒液",
            "after": "毒液"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "选一个回合与当时名次；若该名次对应自己，扣分反转为加分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "指定回合名次 −2；若目标是自己则 +2"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报数字"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「毒液」，开局选中2个数字，分别决定第X回合排名第X的玩家结束时扣2分。",
            "after": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分反转为 +2 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "仅声明一组“回合＋名次”，不是两组目标。确认后的回合与名次保持不变；巨型免疫时不产生变化。"
          }
        ],
        "revisionId": "animal-13-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "选一个回合与当时名次；若该名次对应自己，扣分反转为加分。",
        "after": "选择一个游戏回合及当时名次；毒到自己时 −2 分调整为 +2 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "选一个回合与当时名次；若该名次对应自己，扣分反转为加分。",
            "after": "选择一个游戏回合及当时名次；毒到自己时 −2 分调整为 +2 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "指定回合名次 −2；若目标是自己则 +2",
            "after": "指定回合名次 −2；毒到自己 +2"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分反转为 +2 分。",
            "after": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分。"
          }
        ],
        "revisionId": "animal-13-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T18:47:14+08:00",
        "dateKind": "代码记录时间",
        "summary": "1011 蝮蛇规则更新",
        "before": "到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分。",
        "after": "到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分；目标按当时的真实名次如实认定，可以包含巨型免疫的选手，命中时本次毒液不产生分数变化。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：d76e896",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d76e896dab99112618309d54457c1a279185ef0e",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分。",
            "after": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分；目标按当时的真实名次如实认定，可以包含巨型免疫的选手，命中时本次毒液不产生分数变化。"
          }
        ],
        "revisionId": "animal-13-commit-d76e896dab99112618309d54457c1a279185ef0e",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d76e896dab99112618309d54457c1a279185ef0e"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "选择一个游戏回合及当时名次；毒到自己时 −2 分调整为 +2 分。",
        "after": "指定回合与届时名次；命中自己时 −2 变 +2。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "选择一个游戏回合及当时名次；毒到自己时 −2 分调整为 +2 分。",
            "after": "指定回合与届时名次；命中自己时 −2 变 +2。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "指定回合名次 −2；毒到自己 +2",
            "after": "毒到别人扣分，毒到自己加分"
          }
        ],
        "revisionId": "animal-13-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。",
        "after": "赛前声明一组“游戏回合＋当时名次”。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前申报「毒液」，选择一个游戏回合及该回合当时的名次。到指定回合后，裁判确认对应玩家：若目标是其他玩家，该玩家本局 −2 分；若毒液命中技能主体本人，则将原本的 −2 分调整为 +2 分；目标按当时的真实名次如实认定，可以包含巨型免疫的选手，命中时本次毒液不产生分数变化。",
            "after": "赛前声明一组“游戏回合＋当时名次”。到指定回合后，按真实名次确定目标：命中其他玩家，该玩家 −2 分；命中自己，则自己 +2 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "仅声明一组“回合＋名次”，不是两组目标。确认后的回合与名次保持不变；巨型免疫时不产生变化。",
            "after": "仅声明一组数字；实际目标由裁判到指定回合核对。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "按真实名次命中巨型保护者时仍保留记录，但不产生分数变化。\n命中自己时原始技能分已为 +2 分；如再受到反弹保护，则按这个 +2 分继续逐层反转。"
          }
        ],
        "revisionId": "animal-13-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增蝮蛇：毒液",
        "before": "",
        "after": "本局游戏中拥有技能「毒液」，开局选中2个数字，分别决定第X回合排名第X的玩家结束时扣2分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 5 页",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "毒液"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "生死有命"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「毒液」，开局选中2个数字，分别决定第X回合排名第X的玩家结束时扣2分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "生死有命，富贵在天。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-13-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "14": {
    "author": {
      "name": "隐蔽之裤#566925",
      "names": [
        "隐蔽之裤#566925"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "猴子交互说明整理",
        "before": "竞猜本身不对被竞猜者施加技能，熊的名次也可如实竞猜。\n猜中的每条 +1 分分别处理熊的巨型、乌龟玄甲与臭鼬反弹；未猜中不产生积分。",
        "after": "竞猜本身不对被竞猜者施加技能，受熊「巨型」保护的选手也可如实竞猜名次。\n猜中的每条 +1 分，分别处理熊「巨型」、乌龟「玄甲回响」与臭鼬「反弹」；未猜中不产生积分。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "竞猜本身不对被竞猜者施加技能，熊的名次也可如实竞猜。\n猜中的每条 +1 分分别处理熊的巨型、乌龟玄甲与臭鼬反弹；未猜中不产生积分。",
            "after": "竞猜本身不对被竞猜者施加技能，受熊「巨型」保护的选手也可如实竞猜名次。\n猜中的每条 +1 分，分别处理熊「巨型」、乌龟「玄甲回响」与臭鼬「反弹」；未猜中不产生积分。"
          }
        ],
        "revisionId": "animal-14-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「投注」，开局进行一次竞猜，猜对吃鸡玩家＋2分，猜对速8玩家＋1分，都猜对了＋3分。",
        "after": "本局游戏中拥有技能「投注」。开局进行 1 次竞猜，猜对吃鸡玩家 +2 分，猜对速 8 玩家 +1 分，都猜对了 +3 分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "投注",
            "after": "投注"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前分别猜吃鸡与速八玩家；猜中对应项得分，都猜中 +3 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "猜吃鸡 +2，猜速八 +1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报竞猜"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「投注」，开局进行一次竞猜，猜对吃鸡玩家＋2分，猜对速8玩家＋1分，都猜对了＋3分。",
            "after": "本局游戏中拥有技能「投注」。开局进行 1 次竞猜，猜对吃鸡玩家 +2 分，猜对速 8 玩家 +1 分，都猜对了 +3 分。"
          }
        ],
        "revisionId": "animal-14-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前分别猜吃鸡与速八玩家；猜中对应项得分，都猜中 +3 分。",
        "after": "赛前各猜一名吃鸡、速八玩家，猜中得分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前分别猜吃鸡与速八玩家；猜中对应项得分，都猜中 +3 分。",
            "after": "赛前各猜一名吃鸡、速八玩家，猜中得分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "猜吃鸡 +2，猜速八 +1",
            "after": "押中吃鸡或速八，下注得分"
          }
        ],
        "revisionId": "animal-14-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局游戏中拥有技能「投注」。",
        "after": "赛前进行 1 次竞猜，分别选择吃鸡与速 8 玩家。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「投注」。开局进行 1 次竞猜，猜对吃鸡玩家 +2 分，猜对速 8 玩家 +1 分，都猜对了 +3 分。",
            "after": "赛前进行 1 次竞猜，分别选择吃鸡与速 8 玩家。猜中吃鸡 +2 分，猜中速 8 +1 分，两项均猜中共 +3 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "按最终第 1、8 名判定，未猜中的项目不加分。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "可以竞猜熊的名次，竞猜不对被猜者施加技能。\n反弹只反转投注者实际猜中的积分，未猜中仍为 0 分。"
          }
        ],
        "revisionId": "animal-14-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "version": "1013",
        "date": "2026-10-12T19:21:02.196Z",
        "dateKind": "议题应用记录时间",
        "summary": "猴子改为竞猜八名选手的唯一最终名次",
        "before": "赛前各猜一名吃鸡、速八玩家，猜中得分。",
        "after": "开局为 8 名选手各猜一个不重复的最终名次。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：猜8人排名 · 大嘟丨落叶#5558",
            "url": "/discussions?topic=37529dbe-5268-4882-96a6-79dd00fc387e",
            "kind": "proposal",
            "author": "大嘟丨落叶#5558"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "投注",
            "after": "火眼金睛"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前各猜一名吃鸡、速八玩家，猜中得分。",
            "after": "开局为 8 名选手各猜一个不重复的最终名次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "押中吃鸡或速八，下注得分",
            "after": "猜中名次，每人 +1 分"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前进行 1 次竞猜，分别选择吃鸡与速 8 玩家。猜中吃鸡 +2 分，猜中速 8 +1 分，两项均猜中共 +3 分。",
            "after": "开局为 8 名选手分别选择一个最终名次，1–8 名各只能下注一次；结算时每猜中一人的名次，自己 +1 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "按最终第 1、8 名判定，未猜中的项目不加分。",
            "after": "技能界面展示 8 名玩家与唯一名次选择；由裁判按最终名次核对。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "可以竞猜熊的名次，竞猜不对被猜者施加技能。\n反弹只反转投注者实际猜中的积分，未猜中仍为 0 分。",
            "after": "竞猜本身不对被竞猜者施加技能，熊的名次也可如实竞猜。\n猜中的每条 +1 分分别处理熊的巨型、乌龟玄甲与臭鼬反弹；未猜中不产生积分。"
          }
        ],
        "revisionId": "animal-14-proposal-37529dbe-5268-4882-96a6-79dd00fc387e",
        "revisionAuthor": {
          "name": "大嘟丨落叶#5558",
          "names": [
            "大嘟丨落叶#5558"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=37529dbe-5268-4882-96a6-79dd00fc387e"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增猴子：投注",
        "before": "",
        "after": "本局游戏中拥有技能「投注」，开局进行一次竞猜，猜对吃鸡玩家＋2分，猜对速8玩家＋1分，都猜对了＋3分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 5 页",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "投注"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "顽皮押注"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「投注」，开局进行一次竞猜，猜对吃鸡玩家＋2分，猜对速8玩家＋1分，都猜对了＋3分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "我是赌狗。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-14-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "15": {
    "author": {
      "name": "灼眼的杀手#51183",
      "names": [
        "灼眼的杀手#51183"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "穿山甲交互说明整理",
        "before": "巨型保护者不受禁上怪限制。\n首局上帝共生从第 9 回合生效，无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。",
        "after": "受熊「巨型」保护的选手不受禁上怪限制。\n首局上帝「共生」从第 9 回合起生效，无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "巨型保护者不受禁上怪限制。\n首局上帝共生从第 9 回合生效，无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。",
            "after": "受熊「巨型」保护的选手不受禁上怪限制。\n首局上帝「共生」从第 9 回合起生效，无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。"
          }
        ],
        "revisionId": "animal-15-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「钻地」，开局前指定一个玩家令其第一、第二回合不许上怪，可以购买，但是不允许上场。",
        "after": "开局前申报「禁上怪」。第 1、2 回合中，除技能主体本人外，所有玩家均不得将随从上场；购买随从仍然允许。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "钻地",
            "after": "禁上怪"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "开局前申报；第 1、2 回合除自己外所有玩家不能上场随从。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "前两回合全场其他玩家不能上怪"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「钻地」，开局前指定一个玩家令其第一、第二回合不许上怪，可以购买，但是不允许上场。",
            "after": "开局前申报「禁上怪」。第 1、2 回合中，除技能主体本人外，所有玩家均不得将随从上场；购买随从仍然允许。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "技能不指定单独目标；裁判在前两回合核对实际布阵，技能主体本人不受限制。首局上帝借用时按规则中的生效时点处理。"
          }
        ],
        "revisionId": "animal-15-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "开局前申报；第 1、2 回合除自己外所有玩家不能上场随从。",
        "after": "进入对局自动生效；第 1、2 回合除自己外全场不得上场随从。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "开局前申报；第 1、2 回合除自己外所有玩家不能上场随从。",
            "after": "进入对局自动生效；第 1、2 回合除自己外全场不得上场随从。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "前两回合全场其他玩家不能上怪",
            "after": "前两回合其他玩家不能上场随从"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "赛前申报",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "开局前申报「禁上怪」。第 1、2 回合中，除技能主体本人外，所有玩家均不得将随从上场；购买随从仍然允许。",
            "after": "「禁上怪」进入对局自动生效；裁判须确认已提醒全体玩家。第 1、2 回合中，除技能主体本人外，所有玩家均不得将随从上场；购买随从仍然允许。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "技能不指定单独目标；裁判在前两回合核对实际布阵，技能主体本人不受限制。首局上帝借用时按规则中的生效时点处理。",
            "after": "技能不指定单独目标；裁判完成全场提醒后确认，随后在前两回合核对实际布阵。首局上帝借用时按规则中的生效时点处理。"
          }
        ],
        "revisionId": "animal-15-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "进入对局自动生效；第 1、2 回合除自己外全场不得上场随从。",
        "after": "进入对局自动生效；前两回合除自己外不能上场随从。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "进入对局自动生效；第 1、2 回合除自己外全场不得上场随从。",
            "after": "进入对局自动生效；前两回合除自己外不能上场随从。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "前两回合其他玩家不能上场随从",
            "after": "前两回合，别人不能上怪"
          }
        ],
        "revisionId": "animal-15-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "「禁上怪」进入对局自动生效；裁判须确认已提醒全体玩家。",
        "after": "进入对局自动生效。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "「禁上怪」进入对局自动生效；裁判须确认已提醒全体玩家。第 1、2 回合中，除技能主体本人外，所有玩家均不得将随从上场；购买随从仍然允许。",
            "after": "进入对局自动生效。第 1、2 回合中，除自己外，全场其他玩家均不得将随从上场；仍可购买随从。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "技能不指定单独目标；裁判完成全场提醒后确认，随后在前两回合核对实际布阵。首局上帝借用时按规则中的生效时点处理。",
            "after": "无需申请，不指定单独目标；裁判赛前确认已提醒全场，再核对前两回合实际布阵。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "巨型保护者不受禁上怪限制。\n首局上帝共生从第 9 回合生效，无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。"
          }
        ],
        "revisionId": "animal-15-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增穿山甲：钻地",
        "before": "",
        "after": "本局游戏中拥有技能「钻地」，开局前指定一个玩家令其第一、第二回合不许上怪，可以购买，但是不允许上场。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 5 页",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "钻地"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "速通地道"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「钻地」，开局前指定一个玩家令其第一、第二回合不许上怪，可以购买，但是不允许上场。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "让你变成低配阿凯。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-15-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "16": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "苍鹰交互说明整理",
        "before": "鹦鹉复制时以鹦鹉的英雄初始护甲为比较基准；上帝借用时以共生者为基准。\n巨型保护者不受鹰眼限制。\n对每名受限者分别处理反弹：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。",
        "after": "鹦鹉「复制」取得鹰眼时，以复制者的英雄初始护甲为比较基准；上帝「共生」借用鹰眼时，以共生者为基准。\n受熊「巨型」保护的选手不受鹰眼限制。\n对每名受限者分别处理臭鼬「反弹」：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制时以鹦鹉的英雄初始护甲为比较基准；上帝借用时以共生者为基准。\n巨型保护者不受鹰眼限制。\n对每名受限者分别处理反弹：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。",
            "after": "鹦鹉「复制」取得鹰眼时，以复制者的英雄初始护甲为比较基准；上帝「共生」借用鹰眼时，以共生者为基准。\n受熊「巨型」保护的选手不受鹰眼限制。\n对每名受限者分别处理臭鼬「反弹」：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。"
          }
        ],
        "revisionId": "animal-16-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「鹰眼」，开局前指定一个玩家一整局只能使用至多两次黑赐。",
        "after": "本局游戏中拥有技能「鹰眼」。开局前指定一个玩家，一整局只能使用至多两次黑赐。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "鹰眼",
            "after": "鹰眼"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "指定一名玩家，限制他本局使用黑暗之赐的总次数。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "目标整局最多 2 次黑赐"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「鹰眼」，开局前指定一个玩家一整局只能使用至多两次黑赐。",
            "after": "本局游戏中拥有技能「鹰眼」。开局前指定一个玩家，一整局只能使用至多两次黑赐。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "裁判确认收到后自动通知目标；目标赛前确认收到才完成准备。实际执行要求由裁判在局内确认完成，需要截图时目标或裁判均可上传。"
          }
        ],
        "revisionId": "animal-16-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "指定一名玩家，限制他本局使用黑暗之赐的总次数。",
        "after": "开局前指定一名玩家，使其整局最多使用 2 次黑赐。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "指定一名玩家，限制他本局使用黑暗之赐的总次数。",
            "after": "开局前指定一名玩家，使其整局最多使用 2 次黑赐。"
          }
        ],
        "revisionId": "animal-16-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:53:46+08:00",
        "dateKind": "代码记录时间",
        "summary": "1012 新增火烈鸟并调整苍鹰鹰眼",
        "before": "开局前指定一名玩家，使其整局最多使用 2 次黑赐。",
        "after": "赛前确认发动，局内登记初始护甲；护甲高于你的玩家整局最多 2 次黑暗之赐。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：苍鹰技能优化 · 念你一代宗师#51999",
            "url": "/discussions?topic=a6c630fd-109f-4899-ba8e-ad8c7bbee418",
            "kind": "proposal",
            "author": "念你一代宗师#51999"
          },
          {
            "label": "规则记录：fc7c0c8",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/fc7c0c8196793c0d3ef91715ce08f6e86856a91b",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "开局前指定一名玩家，使其整局最多使用 2 次黑赐。",
            "after": "赛前确认发动，局内登记初始护甲；护甲高于你的玩家整局最多 2 次黑暗之赐。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "目标整局最多 2 次黑赐",
            "after": "护甲高于你者最多 2 次黑赐"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「鹰眼」。开局前指定一个玩家，一整局只能使用至多两次黑赐。",
            "after": "赛前申报「鹰眼」，由裁判确认发动。进入游戏后第一时间，技能主体配合裁判登记八名玩家的英雄初始护甲。所有英雄初始护甲严格高于技能主体的玩家，本局至多使用两次黑赐；护甲相同或更低者不受限制，巨型免疫。按开局英雄的初始护甲判断，局中护甲增减不改变名单。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "裁判确认收到后自动通知目标；目标赛前确认收到才完成准备。实际执行要求由裁判在局内确认完成，需要截图时目标或裁判均可上传。",
            "after": "不指定单独目标。局内完成全员初始护甲登记后，由裁判核对，自动通知所有实际受限制者；各自确认收到后，裁判核对实际执行并确认完成。鹦鹉复制时以鹦鹉的英雄初始护甲为准，上帝借用时以共生者为准。反弹对每名受限制者分别处理，具体以角色图鉴规则表为准。"
          }
        ],
        "revisionId": "animal-16-proposal-a6c630fd-109f-4899-ba8e-ad8c7bbee418",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=a6c630fd-109f-4899-ba8e-ad8c7bbee418"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前确认发动，局内登记初始护甲；护甲高于你的玩家整局最多 2 次黑暗之赐。",
        "after": "护甲高于你的玩家，整局最多使用 2 次黑暗之赐。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前确认发动，局内登记初始护甲；护甲高于你的玩家整局最多 2 次黑暗之赐。",
            "after": "护甲高于你的玩家，整局最多使用 2 次黑暗之赐。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "护甲高于你者最多 2 次黑赐",
            "after": "鹰眼锁甲，黑赐不能多开"
          }
        ],
        "revisionId": "animal-16-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "进入游戏后第一时间，技能主体配合裁判登记八名玩家的英雄初始护甲。",
        "after": "进入游戏后第一时间，配合裁判登记八名玩家的英雄初始护甲。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前申报「鹰眼」，由裁判确认发动。进入游戏后第一时间，技能主体配合裁判登记八名玩家的英雄初始护甲。所有英雄初始护甲严格高于技能主体的玩家，本局至多使用两次黑赐；护甲相同或更低者不受限制，巨型免疫。按开局英雄的初始护甲判断，局中护甲增减不改变名单。",
            "after": "赛前申报「鹰眼」，由裁判确认发动。进入游戏后第一时间，配合裁判登记八名玩家的英雄初始护甲。所有英雄初始护甲严格高于你的玩家，本局至多使用两次黑赐；相同或更低者不受限制。按开局英雄初始护甲判断，局中护甲增减不改变名单。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "不指定单独目标。局内完成全员初始护甲登记后，由裁判核对，自动通知所有实际受限制者；各自确认收到后，裁判核对实际执行并确认完成。鹦鹉复制时以鹦鹉的英雄初始护甲为准，上帝借用时以共生者为准。反弹对每名受限制者分别处理，具体以角色图鉴规则表为准。",
            "after": "不指定单独目标。裁判核对全员初始护甲后，通知实际受限者；选手确认收到，裁判核对执行并确认完成。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制时以鹦鹉的英雄初始护甲为比较基准；上帝借用时以共生者为基准。\n巨型保护者不受鹰眼限制。\n对每名受限者分别处理反弹：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。"
          }
        ],
        "revisionId": "animal-16-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增苍鹰：鹰眼",
        "before": "",
        "after": "本局游戏中拥有技能「鹰眼」，开局前指定一个玩家一整局只能使用至多两次黑赐。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 5 页",
            "url": "/assets/rules-history/0930.pdf#page=5",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "鹰眼"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "天空霸主"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「鹰眼」，开局前指定一个玩家一整局只能使用至多两次黑赐。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "我赌你开不出第三枪。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-16-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "17": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "MMM#5212",
      "names": [
        "MMM#5212"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "白狼交互说明整理",
        "before": "鹦鹉复制后也须声明三个目标。首局上帝赛前选定的目标后来成为共生者时，忽略自身目标，其余目标仍生效。\n狩猎每条实际技能分分别处理反弹；击杀事实及已声明目标不变。",
        "after": "鹦鹉「复制」取得狩猎后，也须声明三个目标。首局上帝「共生」赛前选定的目标后来成为共生者本人时，只忽略这一自身目标，其余目标仍生效。\n狩猎产生的每条实际技能分，分别处理臭鼬「反弹」；击杀事实及已声明目标不变。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制后也须声明三个目标。首局上帝赛前选定的目标后来成为共生者时，忽略自身目标，其余目标仍生效。\n狩猎每条实际技能分分别处理反弹；击杀事实及已声明目标不变。",
            "after": "鹦鹉「复制」取得狩猎后，也须声明三个目标。首局上帝「共生」赛前选定的目标后来成为共生者本人时，只忽略这一自身目标，其余目标仍生效。\n狩猎产生的每条实际技能分，分别处理臭鼬「反弹」；击杀事实及已声明目标不变。"
          }
        ],
        "revisionId": "animal-17-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「狩猎」，开局选中一个玩家，击杀该玩家+3分，被该名玩家击杀-1分。",
        "after": "赛前指定三名不同的其他玩家。每次真正击杀其中任一目标，自己 +2 分；被其中任一目标真正击杀，自己 −2 分。按裁判登记的每条真实击杀事件逐次结算，普通战斗伤害不计分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "狩猎",
            "after": "狩猎"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前选择三名不同玩家；每次击杀目标 +2 分，被目标击杀 −2 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "猎杀三名目标：击杀 +2，被杀 −2"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「狩猎」，开局选中一个玩家，击杀该玩家+3分，被该名玩家击杀-1分。",
            "after": "赛前指定三名不同的其他玩家。每次真正击杀其中任一目标，自己 +2 分；被其中任一目标真正击杀，自己 −2 分。按裁判登记的每条真实击杀事件逐次结算，普通战斗伤害不计分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "鹦鹉复制后也须选择三个目标；上帝借用时以共生者为技能主体，首局仅第 9 回合起的击杀事件生效。"
          }
        ],
        "revisionId": "animal-17-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "赛前选择三名不同玩家；每次击杀目标 +2 分，被目标击杀 −2 分。",
        "after": "开局指定 3 名目标；击杀目标 +2 分，被目标击杀 −2 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前选择三名不同玩家；每次击杀目标 +2 分，被目标击杀 −2 分。",
            "after": "开局指定 3 名目标；击杀目标 +2 分，被目标击杀 −2 分。"
          }
        ],
        "revisionId": "animal-17-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "开局指定 3 名目标；击杀目标 +2 分，被目标击杀 −2 分。",
        "after": "赛前指定 3 名目标，击杀目标 +2 分、被其击杀 −2 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "开局指定 3 名目标；击杀目标 +2 分，被目标击杀 −2 分。",
            "after": "赛前指定 3 名目标，击杀目标 +2 分、被其击杀 −2 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "猎杀三名目标：击杀 +2，被杀 −2",
            "after": "猎杀目标得分，被猎杀扣分"
          }
        ],
        "revisionId": "animal-17-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "按裁判登记的每条真实击杀事件逐次结算，普通战斗伤害不计分。",
        "after": "按真实击杀逐次结算，普通战斗胜利或伤害不计分。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前指定三名不同的其他玩家。每次真正击杀其中任一目标，自己 +2 分；被其中任一目标真正击杀，自己 −2 分。按裁判登记的每条真实击杀事件逐次结算，普通战斗伤害不计分。",
            "after": "赛前指定三名不同的其他玩家。每次真正击杀其中任一目标，自己 +2 分；被其中任一目标真正击杀，自己 −2 分。按真实击杀逐次结算，普通战斗胜利或伤害不计分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "鹦鹉复制后也须选择三个目标；上帝借用时以共生者为技能主体，首局仅第 9 回合起的击杀事件生效。",
            "after": "击杀事件与发生回合由裁判登记确认。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制后也须声明三个目标。首局上帝赛前选定的目标后来成为共生者时，忽略自身目标，其余目标仍生效。\n狩猎每条实际技能分分别处理反弹；击杀事实及已声明目标不变。"
          }
        ],
        "revisionId": "animal-17-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增白狼：狩猎",
        "before": "",
        "after": "本局游戏中拥有技能「狩猎」，开局选中一个玩家，击杀该玩家+3分，被该名玩家击杀-1分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 6 页",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "狩猎"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "丛林独行侠"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「狩猎」，开局选中一个玩家，击杀该玩家+3分，被该名玩家击杀-1分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "瞄准一人，猎杀时刻。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-17-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "18": {
    "author": {
      "name": "灼眼的杀手#51183",
      "names": [
        "灼眼的杀手#51183"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "灼眼的杀手#51183",
      "names": [
        "灼眼的杀手#51183"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "蜘蛛交互说明整理",
        "before": "鹦鹉复制时也需单独登记确认，以鹦鹉为技能主体。\n投毒目标受巨型保护时不产生投毒计分；实际积分接收者受保护时，其对应技能分同样免疫。\n反弹仅反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。",
        "after": "鹦鹉「复制」取得投毒时，也需单独登记确认，并以复制者为技能主体。\n投毒目标受到熊「巨型」保护时，不产生投毒计分；实际积分接收者受该技能保护时，对应的技能分同样免疫。\n臭鼬「反弹」只反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制时也需单独登记确认，以鹦鹉为技能主体。\n投毒目标受巨型保护时不产生投毒计分；实际积分接收者受保护时，其对应技能分同样免疫。\n反弹仅反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。",
            "after": "鹦鹉「复制」取得投毒时，也需单独登记确认，并以复制者为技能主体。\n投毒目标受到熊「巨型」保护时，不产生投毒计分；实际积分接收者受该技能保护时，对应的技能分同样免疫。\n臭鼬「反弹」只反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。"
          }
        ],
        "revisionId": "animal-18-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「投毒」，开局前指定一名玩家下毒，本局击杀被下毒玩家的选手，同时死亡。",
        "after": "赛前指定一名玩家投毒。本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。普通战斗伤害不触发，按裁判登记的真实击杀事件结算。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "投毒",
            "after": "投毒"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前给一名玩家投毒；亲自击杀得 1 分，其他击杀者扣 2 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "目标的击杀者 −2，自己击杀 +1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「投毒」，开局前指定一名玩家下毒，本局击杀被下毒玩家的选手，同时死亡。",
            "after": "赛前指定一名玩家投毒。本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。普通战斗伤害不触发，按裁判登记的真实击杀事件结算。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "鹦鹉复制时以鹦鹉为技能主体；上帝借用时以共生者为技能主体，首局仅第 9 回合起生效。巨型免疫对应的技能积分变化。"
          }
        ],
        "revisionId": "animal-18-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "赛前给一名玩家投毒；亲自击杀得 1 分，其他击杀者扣 2 分。",
        "after": "赛前指定一名玩家下毒；下毒人免疫该目标的击杀并 +1，其他击杀者 −2。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前给一名玩家投毒；亲自击杀得 1 分，其他击杀者扣 2 分。",
            "after": "赛前指定一名玩家下毒；下毒人免疫该目标的击杀并 +1，其他击杀者 −2。"
          }
        ],
        "revisionId": "animal-18-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T20:28:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "完善雄鸡与蜘蛛的局后登记确认",
        "before": "普通战斗伤害不触发，按裁判登记的真实击杀事件结算。",
        "after": "普通战斗伤害不触发。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：bcac827",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bcac82788124adfca3103c62660a60efc96309f3",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前指定一名玩家投毒。本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。普通战斗伤害不触发，按裁判登记的真实击杀事件结算。",
            "after": "赛前指定一名玩家投毒。本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。普通战斗伤害不触发。局后技能阶段登记目标被谁击杀；未触发也需登记，裁判确认后进入结算。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "鹦鹉复制时以鹦鹉为技能主体；上帝借用时以共生者为技能主体，首局仅第 9 回合起生效。巨型免疫对应的技能积分变化。",
            "after": "鹦鹉复制时也需单独登记确认，以鹦鹉为技能主体；上帝借用时以共生者为技能主体，首局仅第 9 回合起生效。巨型免疫对应的技能积分变化。"
          }
        ],
        "revisionId": "animal-18-commit-bcac82788124adfca3103c62660a60efc96309f3",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bcac82788124adfca3103c62660a60efc96309f3"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前指定一名玩家下毒；下毒人免疫该目标的击杀并 +1，其他击杀者 −2。",
        "after": "给一人下毒，亲自击杀得分，其他人击杀扣分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前指定一名玩家下毒；下毒人免疫该目标的击杀并 +1，其他击杀者 −2。",
            "after": "给一人下毒，亲自击杀得分，其他人击杀扣分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "目标的击杀者 −2，自己击杀 +1",
            "after": "下毒目标，谁杀谁掉分"
          }
        ],
        "revisionId": "animal-18-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。",
        "after": "其他选手真正击杀该目标时，击杀者 −2 分；自己亲自击杀该目标则额外 +1 分，不扣 2 分。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前指定一名玩家投毒。本局真正击杀该目标的其他选手 −2 分；若技能主体本人亲自击杀该目标，则额外 +1 分，不扣 2 分（蛛网捕猎成功）。普通战斗伤害不触发。局后技能阶段登记目标被谁击杀；未触发也需登记，裁判确认后进入结算。",
            "after": "赛前指定一名玩家投毒。其他选手真正击杀该目标时，击杀者 −2 分；自己亲自击杀该目标则额外 +1 分，不扣 2 分。普通战斗伤害不触发。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "鹦鹉复制时也需单独登记确认，以鹦鹉为技能主体；上帝借用时以共生者为技能主体，首局仅第 9 回合起生效。巨型免疫对应的技能积分变化。",
            "after": "局后技能阶段登记目标被谁击杀；未触发也需登记，裁判确认后进入结算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制时也需单独登记确认，以鹦鹉为技能主体。\n投毒目标受巨型保护时不产生投毒计分；实际积分接收者受保护时，其对应技能分同样免疫。\n反弹仅反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。"
          }
        ],
        "revisionId": "animal-18-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增蜘蛛：投毒",
        "before": "",
        "after": "本局游戏中拥有技能「投毒」，开局前指定一名玩家下毒，本局击杀被下毒玩家的选手，同时死亡。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 6 页",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "投毒"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "地下狠角色"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「投毒」，开局前指定一名玩家下毒，本局击杀被下毒玩家的选手，同时死亡。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "炉石女巫+猎人。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-18-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "19": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "names": [
        "大嘟丨落叶#5558"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "sameAsAuthor": false,
      "description": "用户确认的 1013 版最终优化者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "鸳鸯交互说明整理",
        "before": "鹦鹉复制以鹦鹉为绑定主体，上帝借用以共生者为主体；每项绑定均按双方其他技能与裁判修正后的最终得分计算。\n其他动物技能、臭鼬反弹及其收益先结算；苦命鸳鸯奖励按普通技能处理并先计入。鸳鸯最后平分最终得分，平均产生的差值不再反转被臭者得分；臭鼬仍获得该次实际变化取反后的一半，自反弹不获收益。这笔派生收益不递归反弹，也不重新平均。",
        "after": "鹦鹉「复制」取得连锁时，以复制者为绑定主体；上帝「共生」借用连锁时，以共生者为主体。每项绑定均按双方其他技能与裁判修正后的最终得分计算。\n其他动物技能、臭鼬「反弹」及其收益先结算；苦命鸳鸯奖励也按普通技能先计入。连锁最后平分双方最终得分，平均产生的差值不再反转受该效果保护者的得分；臭鼬「反弹」的施加者仍获得该次实际变化取反后的一半，对自身施加时不获额外收益。这笔派生收益不再次触发臭鼬「反弹」，也不重新平均。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制以鹦鹉为绑定主体，上帝借用以共生者为主体；每项绑定均按双方其他技能与裁判修正后的最终得分计算。\n其他动物技能、臭鼬反弹及其收益先结算；苦命鸳鸯奖励按普通技能处理并先计入。鸳鸯最后平分最终得分，平均产生的差值不再反转被臭者得分；臭鼬仍获得该次实际变化取反后的一半，自反弹不获收益。这笔派生收益不递归反弹，也不重新平均。",
            "after": "鹦鹉「复制」取得连锁时，以复制者为绑定主体；上帝「共生」借用连锁时，以共生者为主体。每项绑定均按双方其他技能与裁判修正后的最终得分计算。\n其他动物技能、臭鼬「反弹」及其收益先结算；苦命鸳鸯奖励也按普通技能先计入。连锁最后平分双方最终得分，平均产生的差值不再反转受该效果保护者的得分；臭鼬「反弹」的施加者仍获得该次实际变化取反后的一半，对自身施加时不获额外收益。这笔派生收益不再次触发臭鼬「反弹」，也不重新平均。"
          }
        ],
        "revisionId": "animal-19-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「连锁」，开局前绑定一个玩家，两人如果本局同进前四名,本角色+3分，被绑定玩家+1分。",
        "after": "赛前绑定一名其他玩家。结算时，将自己与目标的初始名次积分相加后除以二，双方均采用这个平均值。若双方分别为第 7、8 名，各额外 +1 分（苦命鸳鸯）。其他技能加减分与裁判修正仍各自独立计算，不参与平均。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "连锁",
            "after": "连锁"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前绑定另一名玩家，结算时双方采用初始名次积分的平均值。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "与绑定目标平分初始名次积分"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「连锁」，开局前绑定一个玩家，两人如果本局同进前四名,本角色+3分，被绑定玩家+1分。",
            "after": "赛前绑定一名其他玩家。结算时，将自己与目标的初始名次积分相加后除以二，双方均采用这个平均值。若双方分别为第 7、8 名，各额外 +1 分（苦命鸳鸯）。其他技能加减分与裁判修正仍各自独立计算，不参与平均。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "平均值保留小数。例如第 1 名 9 分与第 8 名 1 分，双方均按 5 分计算。绑定双方若分别为第 7、8 名，触发「苦命鸳鸯」，各额外 +1 分；同一双方不重复领奖。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体。"
          }
        ],
        "revisionId": "animal-19-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前绑定另一名玩家，结算时双方采用初始名次积分的平均值。",
        "after": "赛前绑定一名玩家，结算时双方采用平均名次积分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前绑定另一名玩家，结算时双方采用初始名次积分的平均值。",
            "after": "赛前绑定一名玩家，结算时双方采用平均名次积分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "与绑定目标平分初始名次积分",
            "after": "绑定一人，双方平分名次分"
          }
        ],
        "revisionId": "animal-19-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "结算时，将自己与目标的初始名次积分相加后除以二，双方均采用这个平均值。",
        "after": "结算时，双方初始名次积分相加后除以二，双方均采用这个平均值。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前绑定一名其他玩家。结算时，将自己与目标的初始名次积分相加后除以二，双方均采用这个平均值。若双方分别为第 7、8 名，各额外 +1 分（苦命鸳鸯）。其他技能加减分与裁判修正仍各自独立计算，不参与平均。",
            "after": "赛前绑定一名其他玩家。结算时，双方初始名次积分相加后除以二，双方均采用这个平均值。若双方分别为第 7、8 名，各额外 +1 分（苦命鸳鸯）。其他技能分与裁判修正各自计算，不参与平均。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "平均值保留小数。例如第 1 名 9 分与第 8 名 1 分，双方均按 5 分计算。绑定双方若分别为第 7、8 名，触发「苦命鸳鸯」，各额外 +1 分；同一双方不重复领奖。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体。",
            "after": "平均值保留小数；同一双方不重复平均，也不重复领取苦命鸳鸯奖励。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制以鹦鹉为绑定主体，上帝借用以共生者为主体；每项绑定均读取双方初始名次积分，不读取已被其他技能改写的分数。\n反弹按积分接收者分别处理平均造成的技能差值与苦命鸳鸯奖励，另一侧不变。"
          }
        ],
        "revisionId": "animal-19-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "version": "1013",
        "date": "2026-10-12T19:21:02.195Z",
        "dateKind": "议题应用记录时间",
        "summary": "鸳鸯最后平分最终得分，臭鼬分享实际变化取反后的一半",
        "before": "赛前绑定一名玩家，结算时双方采用平均名次积分。",
        "after": "赛前绑定一名玩家，结算时双方平分最终得分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：真正的同甘共苦 · PinkYuDeer#5929",
            "url": "/discussions?topic=cc5c9057-ddfd-4d87-ae54-377a936c74fe",
            "kind": "proposal",
            "author": "PinkYuDeer#5929"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前绑定一名玩家，结算时双方采用平均名次积分。",
            "after": "赛前绑定一名玩家，结算时双方平分最终得分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "绑定一人，双方平分名次分",
            "after": "绑定一人，双方平分最终分"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前绑定一名其他玩家。结算时，双方初始名次积分相加后除以二，双方均采用这个平均值。若双方分别为第 7、8 名，各额外 +1 分（苦命鸳鸯）。其他技能分与裁判修正各自计算，不参与平均。",
            "after": "赛前绑定一名其他玩家。结算时先计入双方的其他技能分与裁判修正。若双方分别为第 7、8 名，先各额外 +1 分（苦命鸳鸯）。最后将双方最终得分相加除以二，双方均采用这个平均值。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制以鹦鹉为绑定主体，上帝借用以共生者为主体；每项绑定均读取双方初始名次积分，不读取已被其他技能改写的分数。\n反弹按积分接收者分别处理平均造成的技能差值与苦命鸳鸯奖励，另一侧不变。",
            "after": "鹦鹉复制以鹦鹉为绑定主体，上帝借用以共生者为主体；每项绑定均按双方其他技能与裁判修正后的最终得分计算。\n其他动物技能、臭鼬反弹及其收益先结算；苦命鸳鸯奖励按普通技能处理并先计入。鸳鸯最后平分最终得分，平均产生的差值不再反转被臭者得分；臭鼬仍获得该次实际变化取反后的一半，自反弹不获收益。这笔派生收益不递归反弹，也不重新平均。"
          }
        ],
        "revisionId": "animal-19-proposal-cc5c9057-ddfd-4d87-ae54-377a936c74fe",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=cc5c9057-ddfd-4d87-ae54-377a936c74fe"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增鸳鸯：连锁",
        "before": "",
        "after": "本局游戏中拥有技能「连锁」，开局前绑定一个玩家，两人如果本局同进前四名,本角色+3分，被绑定玩家+1分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 6 页",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "连锁"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "双双对对"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「连锁」，开局前绑定一个玩家，两人如果本局同进前四名,本角色+3分，被绑定玩家+1分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "动物园第一辅助。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-19-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "20": {
    "author": {
      "name": "隐蔽之裤#566925",
      "names": [
        "隐蔽之裤#566925"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "隐蔽之裤#566925",
      "names": [
        "隐蔽之裤#566925"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "熊猫交互说明整理",
        "before": "团宠按每位积分接收者分别处理巨型免疫、玄甲和反弹，0 分不反转。\n首局上帝借用时，不追溯共生生效前已淘汰者的团宠积分。",
        "after": "团宠按每位积分接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；0 分不反转。\n首局上帝「共生」借用团宠时，不追溯共生生效前已淘汰者的团宠积分。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "团宠按每位积分接收者分别处理巨型免疫、玄甲和反弹，0 分不反转。\n首局上帝借用时，不追溯共生生效前已淘汰者的团宠积分。",
            "after": "团宠按每位积分接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；0 分不反转。\n首局上帝「共生」借用团宠时，不追溯共生生效前已淘汰者的团宠积分。"
          }
        ],
        "revisionId": "animal-20-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整",
        "before": "本局游戏中拥有技能「团宠」，当熊猫在场上时，出局的玩家分数+1分；熊猫出局后，出局的人分数-1分；熊猫自己吃鸡额外+1分。",
        "after": "本局游戏中拥有技能「团宠」。名次低于熊猫的其他玩家分数 +1 分；名次高于熊猫的其他玩家分数 −1 分；熊猫自己第 1 名额外 +1 分。",
        "comparisonLabel": "0930 手册 → 1007 代码存档的完整规则",
        "sources": [
          {
            "label": "对照 0930 原始 PDF",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "团宠",
            "after": "团宠"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "名次低于你的其他玩家 +1，高于你的 −1；自己第 1 名额外 +1。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "名次低于你 +1，高于你 −1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「团宠」，当熊猫在场上时，出局的玩家分数+1分；熊猫出局后，出局的人分数-1分；熊猫自己吃鸡额外+1分。",
            "after": "本局游戏中拥有技能「团宠」。名次低于熊猫的其他玩家分数 +1 分；名次高于熊猫的其他玩家分数 −1 分；熊猫自己第 1 名额外 +1 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "同回合淘汰不自动推定先后，由裁判补充时点裁定；自己非第 1 名时不加减团宠积分。"
          }
        ],
        "revisionId": "animal-20-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "名次低于你的其他玩家 +1，高于你的 −1；自己第 1 名额外 +1。",
        "after": "名次低于你者 +1 分，高于你者 −1 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "名次低于你的其他玩家 +1，高于你的 −1；自己第 1 名额外 +1。",
            "after": "名次低于你者 +1 分，高于你者 −1 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "名次低于你 +1，高于你 −1",
            "after": "熊猫护佑，名次两侧有奖有罚"
          }
        ],
        "revisionId": "animal-20-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "本局游戏中拥有技能「团宠」。",
        "after": "进入对局自动生效。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "本局游戏中拥有技能「团宠」。名次低于熊猫的其他玩家分数 +1 分；名次高于熊猫的其他玩家分数 −1 分；熊猫自己第 1 名额外 +1 分。",
            "after": "进入对局自动生效。最终名次低于你的其他玩家各 +1 分，高于你的其他玩家各 −1 分；自己为第 1 名时额外 +1 分，否则自身不加减分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "同回合淘汰不自动推定先后，由裁判补充时点裁定；自己非第 1 名时不加减团宠积分。",
            "after": "同回合淘汰不直接推定先后，由裁判补充时点裁定。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "团宠按每位积分接收者分别处理巨型免疫、玄甲和反弹，0 分不反转。\n首局上帝借用时，不追溯共生生效前已淘汰者的团宠积分。"
          }
        ],
        "revisionId": "animal-20-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      },
      {
        "pdfArchive": "0930",
        "version": "0930",
        "date": "2026-09-30",
        "dateKind": "用户确认的手册日期",
        "summary": "首车畅聊至凌晨三点规则版新增熊猫：团宠",
        "before": "",
        "after": "本局游戏中拥有技能「团宠」，当熊猫在场上时，出局的玩家分数+1分；熊猫出局后，出局的人分数-1分；熊猫自己吃鸡额外+1分。",
        "comparisonLabel": "原版完整技能正文",
        "sources": [
          {
            "label": "首车畅聊至凌晨三点规则版原始 PDF · 第 6 页",
            "url": "/assets/rules-history/0930.pdf#page=6",
            "kind": "pdf"
          },
          {
            "label": "本版共同规则 · 第 1 页",
            "url": "/assets/rules-history/0930.pdf#page=1",
            "kind": "pdf"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "field": "skill",
            "label": "技能名称",
            "before": "",
            "after": "团宠"
          },
          {
            "field": "tagline",
            "label": "动物称号",
            "before": "",
            "after": "一代宗师"
          },
          {
            "field": "rules",
            "label": "完整规则",
            "before": "",
            "after": "本局游戏中拥有技能「团宠」，当熊猫在场上时，出局的玩家分数+1分；熊猫出局后，出局的人分数-1分；熊猫自己吃鸡额外+1分。"
          },
          {
            "field": "positioning",
            "label": "手册定位",
            "before": "",
            "after": "国宝控场不带怕的。"
          },
          {
            "field": "historicalContext",
            "label": "本版手册的共同规则（历史口径）",
            "before": "",
            "after": "首局抽签序号 1–8 每人禁用一名动物（20 BAN 8），随后从剩余角色池随机分配；后续每局积分后两名每人先禁用四名，再各选一名，其他玩家按前一局积分由低到高选择；同分按序号由小到大。\n所有角色效果仅对技能角色有效；例如偷分与绑定积分作用于同一角色时，均以角色初始分计算。"
          }
        ],
        "revisionId": "animal-20-pdf-0930",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      }
    ],
    "pending": [
      {
        "field": "首次发布与准确日期",
        "reason": "已补齐0930 手册正文；原稿未标准确发布日期，现有存档不能证明首次发布。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "21": {
    "author": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "PinkYuDeer#5929",
      "names": [
        "PinkYuDeer#5929"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "刺猬交互说明整理",
        "before": "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分。\n反弹只反转作用人的实际 −1 分，不改变伤害阈值或每项对每人一次的限制。\n首局上帝借用只登记第 9 回合起本项反甲生效窗口内的来源。",
        "after": "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分。\n臭鼬「反弹」只反转作用人的实际 −1 分，不改变伤害阈值或每项对每人一次的限制。\n首局上帝「共生」借用反甲，只登记第 9 回合起本项技能生效窗口内的来源。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分。\n反弹只反转作用人的实际 −1 分，不改变伤害阈值或每项对每人一次的限制。\n首局上帝借用只登记第 9 回合起本项反甲生效窗口内的来源。",
            "after": "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分。\n臭鼬「反弹」只反转作用人的实际 −1 分，不改变伤害阈值或每项对每人一次的限制。\n首局上帝「共生」借用反甲，只登记第 9 回合起本项技能生效窗口内的来源。"
          }
        ],
        "revisionId": "animal-21-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整新增",
        "before": "",
        "after": "单回合对你造成至少 10 点伤害的作用人，结算扣 1 分；每项反甲对同一人最多扣一次。",
        "comparisonLabel": "最早存档的核心机制",
        "sources": [
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "反甲"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "单回合对你造成至少 10 点伤害的作用人，结算扣 1 分；每项反甲对同一人最多扣一次。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "单次伤害 ≥10 的作用人 −1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "「反甲」进入对局自动生效，无需申请发动。本局单回合对自己造成至少 10 点伤害的作用人，结算时扣该作用人 1 分；多回合伤害不累计。每项反甲对同一名作用人最多扣 1 分，多个独立反甲可分别扣分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "局中登记作用人，默认提供 1 个槽，可增加或减少；游戏回合与扣血选填，填写扣血时须至少 10 点。没有达标作用人时可确认无触发。选手登记须由裁判批准，裁判也可直接登记；只登记本项反甲生效窗口内的来源，上帝首局第 9 回合起才生效。"
          }
        ],
        "revisionId": "animal-21-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "单回合对你造成至少 10 点伤害的作用人，结算扣 1 分；每项反甲对同一人最多扣一次。",
        "after": "单回合对自己造成至少 10 点伤害的作用人 −1 分；多回合伤害不累计。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "单回合对你造成至少 10 点伤害的作用人，结算扣 1 分；每项反甲对同一人最多扣一次。",
            "after": "单回合对自己造成至少 10 点伤害的作用人 −1 分；多回合伤害不累计。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "单次伤害 ≥10 的作用人 −1",
            "after": "单回合伤害 ≥10 的作用人 −1"
          }
        ],
        "revisionId": "animal-21-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "单回合对自己造成至少 10 点伤害的作用人 −1 分；多回合伤害不累计。",
        "after": "单回合受到至少 10 点伤害，作用人 −1 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "单回合对自己造成至少 10 点伤害的作用人 −1 分；多回合伤害不累计。",
            "after": "单回合受到至少 10 点伤害，作用人 −1 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "单回合伤害 ≥10 的作用人 −1",
            "after": "刺多扎手，打我扣分！"
          }
        ],
        "revisionId": "animal-21-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "「反甲」进入对局自动生效，无需申请发动。",
        "after": "进入对局自动生效，无需申请。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "「反甲」进入对局自动生效，无需申请发动。本局单回合对自己造成至少 10 点伤害的作用人，结算时扣该作用人 1 分；多回合伤害不累计。每项反甲对同一名作用人最多扣 1 分，多个独立反甲可分别扣分。",
            "after": "进入对局自动生效，无需申请。本局单回合对你造成至少 10 点伤害的作用人，结算时 −1 分；多回合伤害不累计，每项反甲对同一人最多扣 1 分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "局中登记作用人，默认提供 1 个槽，可增加或减少；游戏回合与扣血选填，填写扣血时须至少 10 点。没有达标作用人时可确认无触发。选手登记须由裁判批准，裁判也可直接登记；只登记本项反甲生效窗口内的来源，上帝首局第 9 回合起才生效。",
            "after": "局中登记达标作用人，由裁判核对；回合与伤害可选填，填写伤害时须至少 10 点。未触发也应登记。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分。\n反弹只反转作用人的实际 −1 分，不改变伤害阈值或每项对每人一次的限制。\n首局上帝借用只登记第 9 回合起本项反甲生效窗口内的来源。"
          }
        ],
        "revisionId": "animal-21-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      }
    ],
    "pending": [
      {
        "field": "1007 之前的首次发布版本与规则",
        "reason": "版本库从 1007 开始，缺少更早的规则原稿与发布时间。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "22": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "孔雀交互说明整理",
        "before": "孔雀两侧的技能分独立处理巨型免疫、玄甲与反弹，回合、种族与数量条件不变；0 分不反转。\n首局上帝借用仅第 9 回合起的声明回合生效。",
        "after": "开屏双方的技能分独立处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」；回合、种族与数量条件不变，0 分不反转。\n首局上帝「共生」借用开屏，仅第 9 回合起的声明回合生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "孔雀两侧的技能分独立处理巨型免疫、玄甲与反弹，回合、种族与数量条件不变；0 分不反转。\n首局上帝借用仅第 9 回合起的声明回合生效。",
            "after": "开屏双方的技能分独立处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」；回合、种族与数量条件不变，0 分不反转。\n首局上帝「共生」借用开屏，仅第 9 回合起的声明回合生效。"
          }
        ],
        "revisionId": "animal-22-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整新增",
        "before": "",
        "after": "赛前声明三个不同回合与一个种族；对战时双方各有至少两个该族随从才一起得分。",
        "comparisonLabel": "最早存档的核心机制",
        "sources": [
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "开屏"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前声明三个不同回合与一个种族；对战时双方各有至少两个该族随从才一起得分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "双方达标各 +1，否则未达标 −1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "赛前声明任意三个不同的游戏回合数及一个随从种族；中立独立算作一种种族。在每个声明回合，分别核对技能主体与该回合实际对手的场上随从：双方均有至少两个声明种族的随从时，双方各 +1 分；否则，各自未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计随从数量。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "赛前声明提交后自动确认；局中登记实际对手及双方该种族的随从数量，由裁判核对战斗记录。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的声明回合生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转实际产生的动物技能分，0 分不反转。"
          }
        ],
        "revisionId": "animal-22-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "赛前声明三个不同回合与一个种族；对战时双方各有至少两个该族随从才一起得分。",
        "after": "赛前声明任意三个不同游戏回合数及一种随从种族；每个回合分别核对双方阵容。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前声明三个不同回合与一个种族；对战时双方各有至少两个该族随从才一起得分。",
            "after": "赛前声明任意三个不同游戏回合数及一种随从种族；每个回合分别核对双方阵容。"
          }
        ],
        "revisionId": "animal-22-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-08T22:07:24+08:00",
        "dateKind": "代码记录时间",
        "summary": "孔雀可选一至两个种族，种族列表同步调整",
        "before": "赛前声明任意三个不同游戏回合数及一种随从种族；每个回合分别核对双方阵容。",
        "after": "赛前声明 3 个不同回合及 1–2 个种族；每方所选种族合计至少 2 个随从。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2c28cec",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2c28cecca6f3d1ee06fbc54f04c7ec1e09b2f32a",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前声明任意三个不同游戏回合数及一种随从种族；每个回合分别核对双方阵容。",
            "after": "赛前声明 3 个不同回合及 1–2 个种族；每方所选种族合计至少 2 个随从。"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前声明任意三个不同的游戏回合数及一个随从种族；中立独立算作一种种族。在每个声明回合，分别核对技能主体与该回合实际对手的场上随从：双方均有至少两个声明种族的随从时，双方各 +1 分；否则，各自未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计随从数量。",
            "after": "赛前声明任意三个不同的游戏回合数及一至两个不同的随从种族；中立独立算作一种种族。在每个声明回合，分别核对技能主体与该回合实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从只计一次。否则，各自未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计随从数量。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "赛前声明提交后自动确认；局中登记实际对手及双方该种族的随从数量，由裁判核对战斗记录。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的声明回合生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转实际产生的动物技能分，0 分不反转。",
            "after": "赛前声明提交后自动确认；局中登记实际对手及双方所选种族的随从合计数，由裁判核对战斗记录。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的声明回合生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转实际产生的动物技能分，0 分不反转。"
          }
        ],
        "revisionId": "animal-22-commit-2c28cecca6f3d1ee06fbc54f04c7ec1e09b2f32a",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前声明 3 个不同回合及 1–2 个种族；每方所选种族合计至少 2 个随从。",
        "after": "指定 3 个回合、1–2 个种族，双方各有至少 2 只算达标。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前声明 3 个不同回合及 1–2 个种族；每方所选种族合计至少 2 个随从。",
            "after": "指定 3 个回合、1–2 个种族，双方各有至少 2 只算达标。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "双方达标各 +1，否则未达标 −1",
            "after": "三回合选种族，双方达标得分"
          }
        ],
        "revisionId": "animal-22-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "在每个声明回合，分别核对技能主体与该回合实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从只计一次。",
        "after": "每个声明回合的战斗阶段，核对你与实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从只计一次。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前声明任意三个不同的游戏回合数及一至两个不同的随从种族；中立独立算作一种种族。在每个声明回合，分别核对技能主体与该回合实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从只计一次。否则，各自未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计随从数量。",
            "after": "赛前声明任意三个不同的游戏回合数及一至两个不同的随从种族；中立独立算作一种种族。每个声明回合的战斗阶段，核对你与实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从只计一次。否则，未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计数量。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "赛前声明提交后自动确认；局中登记实际对手及双方所选种族的随从合计数，由裁判核对战斗记录。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的声明回合生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转实际产生的动物技能分，0 分不反转。",
            "after": "赛前声明提交后自动确认；局中登记实际对手及双方数量，由裁判核对战斗记录。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "孔雀两侧的技能分独立处理巨型免疫、玄甲与反弹，回合、种族与数量条件不变；0 分不反转。\n首局上帝借用仅第 9 回合起的声明回合生效。"
          }
        ],
        "revisionId": "animal-22-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      }
    ],
    "pending": [
      {
        "field": "1007 之前的首次发布版本与规则",
        "reason": "版本库从 1007 开始，缺少更早的规则原稿与发布时间。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "23": {
    "author": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "description": "用户确认的 1013 版原创作者。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "念你一代宗师#51999",
      "names": [
        "念你一代宗师#51999"
      ],
      "sameAsAuthor": true,
      "description": "用户确认：1013 版最终优化者与原创作者相同。",
      "status": "confirmed",
      "sourceUrl": null,
      "sourceKind": "user-confirmation",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "猫头鹰交互说明整理",
        "before": "梦呓两侧的技能分独立处理巨型免疫、玄甲与反弹，昼夜、胜负与黄昏判定不变。\n首局上帝借用仅第 9 回合起的战斗生效。",
        "after": "梦呓双方的技能分独立处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」；昼夜、胜负与黄昏判定不变。\n首局上帝「共生」借用梦呓，仅第 9 回合起的战斗生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "梦呓两侧的技能分独立处理巨型免疫、玄甲与反弹，昼夜、胜负与黄昏判定不变。\n首局上帝借用仅第 9 回合起的战斗生效。",
            "after": "梦呓双方的技能分独立处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」；昼夜、胜负与黄昏判定不变。\n首局上帝「共生」借用梦呓，仅第 9 回合起的战斗生效。"
          }
        ],
        "revisionId": "animal-23-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T04:26:15+08:00",
        "dateKind": "代码记录时间",
        "summary": "首周初创团队测试结束调整新增",
        "before": "",
        "after": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方扣分，黑夜战胜对手双方加分。",
        "comparisonLabel": "最早存档的核心机制",
        "sources": [
          {
            "label": "最早存档：3c2c2de",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "梦呓"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方扣分，黑夜战胜对手双方加分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "白昼战败双方 −0.5，黑夜战胜双方 +0.5"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "赛前声明一个至少为 6 的游戏回合数作为昼夜分界。分界回合之前为白昼：其他玩家战胜技能主体时，该玩家与技能主体各 −0.5 分。分界回合之后为黑夜：技能主体战胜其他玩家时，双方各 +0.5 分。分界回合为黄昏，当回合不触发梦呓；平局、白昼技能主体获胜及黑夜技能主体落败均不触发。按裁判确认的每条实际战斗胜负记录逐次结算，击杀不是触发条件。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "赛前声明提交后自动确认；局中登记对手、游戏回合与胜负结果，由裁判核对。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的战斗生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转动物技能分，给他人时每层按反转后变化的一半计算，可产生 ±0.25 分。"
          }
        ],
        "revisionId": "animal-23-commit-3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1007",
        "date": "2026-10-07T13:31:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "整合 1007 手册与赛事执行口径",
        "before": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方扣分，黑夜战胜对手双方加分。",
        "after": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方 −0.5，黑夜战胜对手双方 +0.5。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：92c3a3f",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/92c3a3ff47f2da635da9625f6dae82de85c45677",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方扣分，黑夜战胜对手双方加分。",
            "after": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方 −0.5，黑夜战胜对手双方 +0.5。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "赛前声明提交后自动确认；局中登记对手、游戏回合与胜负结果，由裁判核对。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的战斗生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转动物技能分，给他人时每层按反转后变化的一半计算，可产生 ±0.25 分。",
            "after": "赛前声明提交后自动确认；局中登记对手、游戏回合与胜负结果，由裁判核对。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的战斗生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转动物技能分，给他人时每层按反转后变化的一半计算。"
          }
        ],
        "revisionId": "animal-23-commit-92c3a3ff47f2da635da9625f6dae82de85c45677",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "修订记录作者",
          "description": "用户确认的早期规则修订记录作者。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方 −0.5，黑夜战胜对手双方 +0.5。",
        "after": "赛前指定黄昏回合，此前白昼、此后黑夜。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前声明至少第 6 回合的昼夜分界；白昼被战胜双方 −0.5，黑夜战胜对手双方 +0.5。",
            "after": "赛前指定黄昏回合，此前白昼、此后黑夜。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "白昼战败双方 −0.5，黑夜战胜双方 +0.5",
            "after": "白昼战败扣分，黑夜战胜加分"
          }
        ],
        "revisionId": "animal-23-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T02:08:03+08:00",
        "dateKind": "代码记录时间",
        "summary": "调整猫头鹰、小猫和黄鼠狼卡片文案",
        "before": "白昼战败扣分，黑夜战胜加分",
        "after": "白昼战败各 −0.5 分，黑夜战胜各 +0.5 分",
        "comparisonLabel": "核心介绍",
        "sources": [
          {
            "label": "规则记录：5b30f9d",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "白昼战败扣分，黑夜战胜加分",
            "after": "白昼战败各 −0.5 分，黑夜战胜各 +0.5 分"
          }
        ],
        "revisionId": "animal-23-commit-5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "赛前声明一个至少为 6 的游戏回合数作为昼夜分界。",
        "after": "赛前声明一个至少为 6 的游戏回合数为昼夜分界。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前声明一个至少为 6 的游戏回合数作为昼夜分界。分界回合之前为白昼：其他玩家战胜技能主体时，该玩家与技能主体各 −0.5 分。分界回合之后为黑夜：技能主体战胜其他玩家时，双方各 +0.5 分。分界回合为黄昏，当回合不触发梦呓；平局、白昼技能主体获胜及黑夜技能主体落败均不触发。按裁判确认的每条实际战斗胜负记录逐次结算，击杀不是触发条件。",
            "after": "赛前声明一个至少为 6 的游戏回合数为昼夜分界。分界回合之前为白昼：其他玩家战胜你时，双方各 −0.5 分。分界回合之后为黑夜：你战胜其他玩家时，双方各 +0.5 分。分界回合为黄昏，不触发梦呓；平局、白昼你获胜及黑夜你落败均不触发。按实际战斗胜负逐次结算，无需击杀。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "赛前声明提交后自动确认；局中登记对手、游戏回合与胜负结果，由裁判核对。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的战斗生效。巨型免疫对应的动物技能积分变化；臭鼬仅逐条反转动物技能分，给他人时每层按反转后变化的一半计算。",
            "after": "赛前声明提交后自动确认；局中登记对手、回合与胜负，由裁判核对。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "梦呓两侧的技能分独立处理巨型免疫、玄甲与反弹，昼夜、胜负与黄昏判定不变。\n首局上帝借用仅第 9 回合起的战斗生效。"
          }
        ],
        "revisionId": "animal-23-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      }
    ],
    "pending": [
      {
        "field": "1007 之前的首次发布版本与规则",
        "reason": "版本库从 1007 开始，缺少更早的规则原稿与发布时间。"
      },
      {
        "field": "早期调整的意见来源",
        "reason": "1007 存档及部分后续 Git 修订没有可核对的议事厅提案，需补充群讨论或原稿链接。"
      }
    ]
  },
  "24": {
    "author": {
      "name": "MMM#5212",
      "description": "五德议题由念你一代宗师#51999提交。",
      "status": "confirmed",
      "sourceUrl": "/discussions?topic=a8e18536-e7a4-4003-ac43-bcc5a7ec077a",
      "identitySource": "真实账户与该议题评论中的完整战网 ID",
      "attributionSource": "用户明确指定"
    },
    "optimizer": {
      "name": "待确认",
      "description": "五德议题由 念你一代宗师#51999 提交；最终定稿归属待确认。",
      "status": "pending",
      "sourceUrl": "/discussions?topic=a8e18536-e7a4-4003-ac43-bcc5a7ec077a"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "雄鸡交互说明整理",
        "before": "鹦鹉复制的五德以鹦鹉为主体，「仁」同样在局后单独登记确认。\n所有五德分数均属动物技能分，按每位接收者分别处理巨型免疫、玄甲和反弹，不改变夺冠、护甲、战斗或存活条件。\n首局上帝借用只对生效窗口内的五德触发计分；首次击杀若发生在第 9 回合前，不改用后一次击杀触发仁。",
        "after": "鹦鹉「复制」取得五德时，以复制者为技能主体；「仁」同样需要在局后单独登记确认。\n所有五德分数均属动物技能分，按每位接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；夺冠、护甲、战斗与存活条件不变。\n首局上帝「共生」借用五德，只对生效窗口内的触发计分；首次击杀若发生在第 9 回合前，不改用后一次击杀触发「仁」。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "鹦鹉复制的五德以鹦鹉为主体，「仁」同样在局后单独登记确认。\n所有五德分数均属动物技能分，按每位接收者分别处理巨型免疫、玄甲和反弹，不改变夺冠、护甲、战斗或存活条件。\n首局上帝借用只对生效窗口内的五德触发计分；首次击杀若发生在第 9 回合前，不改用后一次击杀触发仁。",
            "after": "鹦鹉「复制」取得五德时，以复制者为技能主体；「仁」同样需要在局后单独登记确认。\n所有五德分数均属动物技能分，按每位接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；夺冠、护甲、战斗与存活条件不变。\n首局上帝「共生」借用五德，只对生效窗口内的触发计分；首次击杀若发生在第 9 回合前，不改用后一次击杀触发「仁」。"
          }
        ],
        "revisionId": "animal-24-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T18:47:14+08:00",
        "dateKind": "代码记录时间",
        "summary": "1011 新增雄鸡五德",
        "before": "",
        "after": "文武加冕，勇战扬名，仁惠全场，失冠受罚。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：雄鸡 · 念你一代宗师#51999",
            "url": "/discussions?topic=a8e18536-e7a4-4003-ac43-bcc5a7ec077a",
            "kind": "proposal",
            "author": "念你一代宗师#51999"
          },
          {
            "label": "最早存档：d76e896",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/d76e896dab99112618309d54457c1a279185ef0e",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "五德"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "文武加冕，勇战扬名，仁惠全场，失冠受罚。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "夺冠加分，失冠受罚"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "首戴冠者，文也；夺冠 +2 分。\n足搏距者，武也；夺冠时仍有护甲，再 +1 分。\n临敌不惧，勇也；战斗开始时，对手生命值高于你（不含护甲），本次对其造成至少 10 点伤害，+1 分；每局限一次。\n得食相呼，仁也；首次真正淘汰对手后，当时仍存活的所有玩家各 +1 分，包含自己。\n报晓不失，信也；第 1 名不扣分；第 2–8 名扣除与名次数值相同的积分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；「武」登记夺冠时的护甲，由裁判核对。「仁」按裁判登记的首次真实击杀及当时存活名单结算；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。"
          }
        ],
        "revisionId": "animal-24-proposal-a8e18536-e7a4-4003-ac43-bcc5a7ec077a",
        "revisionAuthor": {
          "name": "念你一代宗师#51999",
          "names": [
            "念你一代宗师#51999"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=a8e18536-e7a4-4003-ac43-bcc5a7ec077a"
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T20:28:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "完善雄鸡与蜘蛛的局后登记确认",
        "before": "\n得食相呼，仁也；首次真正淘汰对手后，当时仍存活的所有玩家各 +1 分，包含自己。",
        "after": "\n得食相呼，仁也；首次淘汰对手的回合结束后，仍存活的所有玩家各 +1 分（含自己）；同回合出局者不计。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：bcac827",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bcac82788124adfca3103c62660a60efc96309f3",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "首戴冠者，文也；夺冠 +2 分。\n足搏距者，武也；夺冠时仍有护甲，再 +1 分。\n临敌不惧，勇也；战斗开始时，对手生命值高于你（不含护甲），本次对其造成至少 10 点伤害，+1 分；每局限一次。\n得食相呼，仁也；首次真正淘汰对手后，当时仍存活的所有玩家各 +1 分，包含自己。\n报晓不失，信也；第 1 名不扣分；第 2–8 名扣除与名次数值相同的积分。",
            "after": "首戴冠者，文也；夺冠 +2 分。\n足搏距者，武也；夺冠时仍有护甲，再 +1 分。\n临敌不惧，勇也；战斗开始时，对手生命值高于你（不含护甲），本次对其造成至少 10 点伤害，+1 分；每局限一次。\n得食相呼，仁也；首次淘汰对手的回合结束后，仍存活的所有玩家各 +1 分（含自己）；同回合出局者不计。\n报晓不失，信也；第 1 名不扣分；第 2–8 名扣除与名次数值相同的积分。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；「武」登记夺冠时的护甲，由裁判核对。「仁」按裁判登记的首次真实击杀及当时存活名单结算；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。",
            "after": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；「武」登记夺冠时的护甲，由裁判核对。「仁」在局后技能阶段登记首次击杀及该回合结束后的存活名单；未触发也需登记，由裁判确认后进入结算。鹦鹉复制时同样登记确认；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。"
          }
        ],
        "revisionId": "animal-24-commit-bcac82788124adfca3103c62660a60efc96309f3",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bcac82788124adfca3103c62660a60efc96309f3"
        }
      },
      {
        "version": "1011",
        "date": "2026-10-11T21:36:09+08:00",
        "dateKind": "代码记录时间",
        "summary": "雄鸡仁计入存活的自己，夺冠护甲局后确认",
        "before": "局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；「武」登记夺冠时的护甲，由裁判核对。",
        "after": "局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；夺冠后在局后登记「武」的有甲或无甲状态，由裁判确认。",
        "comparisonLabel": "登记说明",
        "sources": [
          {
            "label": "规则记录：bc43add",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bc43add8fd9ab00da9bd98a7859a32d856983c6b",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "登记说明",
            "field": "note",
            "before": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；「武」登记夺冠时的护甲，由裁判核对。「仁」在局后技能阶段登记首次击杀及该回合结束后的存活名单；未触发也需登记，由裁判确认后进入结算。鹦鹉复制时同样登记确认；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。",
            "after": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；夺冠后在局后登记「武」的有甲或无甲状态，由裁判确认。「仁」在局后技能阶段登记首次击杀及该回合结束后的存活名单；未触发也需登记，由裁判确认后进入结算。鹦鹉复制时同样登记确认；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。"
          }
        ],
        "revisionId": "animal-24-commit-bc43add8fd9ab00da9bd98a7859a32d856983c6b",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/bc43add8fd9ab00da9bd98a7859a32d856983c6b"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "文武加冕，勇战扬名，仁惠全场，失冠受罚。",
        "after": "夺冠、护甲、勇战、首杀可加分；未夺冠按名次扣分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "文武加冕，勇战扬名，仁惠全场，失冠受罚。",
            "after": "夺冠、护甲、勇战、首杀可加分；未夺冠按名次扣分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "夺冠加分，失冠受罚",
            "after": "夺冠带甲，勇战首杀；失冠按名次扣分"
          }
        ],
        "revisionId": "animal-24-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；夺冠后在局后登记「武」的有甲或无甲状态，由裁判确认。",
        "after": "「文」「信」按最终名次结算。",
        "comparisonLabel": "登记说明",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "登记说明",
            "field": "note",
            "before": "进入对局自动生效，无需申请。局中登记「勇」的实际对手、回合、双方战前生命与造成伤害，可登记多个回合，每局最多 +1 分；夺冠后在局后登记「武」的有甲或无甲状态，由裁判确认。「仁」在局后技能阶段登记首次击杀及该回合结束后的存活名单；未触发也需登记，由裁判确认后进入结算。鹦鹉复制时同样登记确认；「文」「信」按最终名次自动结算。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起生效。所有五德分数均属动物技能分，免疫、玄甲回响与反弹照常处理。",
            "after": "进入对局自动生效，无需申请。「文」「信」按最终名次结算。局中可登记多次「勇」，每局只加一次；夺冠后局后登记「武」的有甲或无甲。「仁」须在局后技能阶段登记首次击杀与回合结束后的存活名单，未触发也需登记；由裁判确认后结算。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "鹦鹉复制的五德以鹦鹉为主体，「仁」同样在局后单独登记确认。\n所有五德分数均属动物技能分，按每位接收者分别处理巨型免疫、玄甲和反弹，不改变夺冠、护甲、战斗或存活条件。\n首局上帝借用只对生效窗口内的五德触发计分；首次击杀若发生在第 9 回合前，不改用后一次击杀触发仁。"
          }
        ],
        "revisionId": "animal-24-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      }
    ],
    "pending": [
      {
        "field": "最终优化者",
        "reason": "五德议题由 念你一代宗师#51999 提交；最终定稿归属待确认。 Git 提交者、提案提交者和参与评论者不直接等同最终优化者，需补充明确署名或确认。"
      }
    ]
  },
  "25": {
    "author": {
      "name": "大嘟丨落叶#5558",
      "description": "提出「操纵」的新动物议题，已采纳并应用。",
      "status": "confirmed",
      "sourceUrl": "/discussions?topic=5970b736-fea1-4cfb-a219-c0266c5490be"
    },
    "optimizer": {
      "name": "待确认",
      "description": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。",
      "status": "pending",
      "sourceUrl": "/discussions?topic=5970b736-fea1-4cfb-a219-c0266c5490be"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "火烈鸟交互说明整理",
        "before": "操纵技能分按每位接收者分别处理巨型免疫、玄甲和反弹，目标保密、真实击杀及整局平分条件不变。\n操纵目标后来受到巨型保护时，其保护窗口内的击杀不计入操纵。\n首局上帝借用只统计第 9 回合起的有效击杀；该生效窗口内无有效击杀仍扣 1.5 分。",
        "after": "操纵技能分按每位接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；目标保密、真实击杀及整局平分条件不变。\n操纵目标后来受到熊「巨型」保护时，其保护窗口内的击杀不计入操纵。\n首局上帝「共生」借用操纵，只统计第 9 回合起的有效击杀；该生效窗口内没有有效击杀，仍扣 1.5 分。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "操纵技能分按每位接收者分别处理巨型免疫、玄甲和反弹，目标保密、真实击杀及整局平分条件不变。\n操纵目标后来受到巨型保护时，其保护窗口内的击杀不计入操纵。\n首局上帝借用只统计第 9 回合起的有效击杀；该生效窗口内无有效击杀仍扣 1.5 分。",
            "after": "操纵技能分按每位接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；目标保密、真实击杀及整局平分条件不变。\n操纵目标后来受到熊「巨型」保护时，其保护窗口内的击杀不计入操纵。\n首局上帝「共生」借用操纵，只统计第 9 回合起的有效击杀；该生效窗口内没有有效击杀，仍扣 1.5 分。"
          }
        ],
        "revisionId": "animal-25-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:53:46+08:00",
        "dateKind": "代码记录时间",
        "summary": "1012 新增火烈鸟并调整苍鹰鹰眼",
        "before": "",
        "after": "赛前秘密选择另一名玩家；目标每击杀一人，你 +1.5 分，零击杀则 −1.5 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：火烈鸟 · 大嘟丨落叶#5558",
            "url": "/discussions?topic=5970b736-fea1-4cfb-a219-c0266c5490be",
            "kind": "proposal",
            "author": "大嘟丨落叶#5558"
          },
          {
            "label": "最早存档：fc7c0c8",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/fc7c0c8196793c0d3ef91715ce08f6e86856a91b",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "操纵"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛前秘密选择另一名玩家；目标每击杀一人，你 +1.5 分，零击杀则 −1.5 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "目标每次击杀 +1.5，零击杀 −1.5"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "赛前申报"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "赛前秘密指定一名其他玩家为操纵目标，目标不会收到通知，结算时公布。目标每次真正淘汰一名玩家，技能主体 +1.5 分；本局没有有效击杀则技能主体 −1.5 分，普通战斗胜利不计。若目标本局击杀技能主体，双方平分该项「操纵」整局产生的全部击杀加分，目标击杀主体的这一条也计入。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "目标由裁判确认，结算前仅技能发动者与裁判可见。按裁判登记的真实击杀事件结算；平分后每条双方各 +0.75 分，保留小数。只平分本项操纵加分，基础名次积分、其他技能分与裁判修正不参与。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的击杀生效，无有效击杀仍扣 1.5 分。每位接收者的操纵技能分分别处理巨型免疫、玄甲回响与反弹。"
          }
        ],
        "revisionId": "animal-25-proposal-5970b736-fea1-4cfb-a219-c0266c5490be",
        "revisionAuthor": {
          "name": "大嘟丨落叶#5558",
          "names": [
            "大嘟丨落叶#5558"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=5970b736-fea1-4cfb-a219-c0266c5490be"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T01:58:02+08:00",
        "dateKind": "代码记录时间",
        "summary": "精简动物卡片的一句话与定位描述",
        "before": "赛前秘密选择另一名玩家；目标每击杀一人，你 +1.5 分，零击杀则 −1.5 分。",
        "after": "秘密指定一人；其每次击杀你 +1.5 分，零击杀你 −1.5 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "规则记录：2eff123",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "赛前秘密选择另一名玩家；目标每击杀一人，你 +1.5 分，零击杀则 −1.5 分。",
            "after": "秘密指定一人；其每次击杀你 +1.5 分，零击杀你 −1.5 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "目标每次击杀 +1.5，零击杀 −1.5",
            "after": "押中猎手赚分，押错反扣"
          }
        ],
        "revisionId": "animal-25-commit-2eff1231fab68033cc8b96e0bfa9333531889270",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/2eff1231fab68033cc8b96e0bfa9333531889270"
        }
      },
      {
        "version": "1012",
        "date": "2026-10-12T14:45:44+08:00",
        "dateKind": "代码记录时间",
        "summary": "正面精简核心机制，交互说明移入补充资料",
        "before": "赛前秘密指定一名其他玩家为操纵目标，目标不会收到通知，结算时公布。",
        "after": "赛前秘密指定一名其他玩家为操纵目标，结算时公开。",
        "comparisonLabel": "完整规则",
        "sources": [
          {
            "label": "规则记录：cc3fe31",
            "url": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
            "kind": "implementation"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "pending",
        "kind": "changed",
        "diffs": [
          {
            "label": "完整规则",
            "field": "rules",
            "before": "赛前秘密指定一名其他玩家为操纵目标，目标不会收到通知，结算时公布。目标每次真正淘汰一名玩家，技能主体 +1.5 分；本局没有有效击杀则技能主体 −1.5 分，普通战斗胜利不计。若目标本局击杀技能主体，双方平分该项「操纵」整局产生的全部击杀加分，目标击杀主体的这一条也计入。",
            "after": "赛前秘密指定一名其他玩家为操纵目标，结算时公开。目标每次真正淘汰一名玩家，你 +1.5 分；整局零有效击杀，你 −1.5 分，普通战斗胜利不计。若目标本局击杀你，双方平分本项「操纵」整局的全部击杀加分，击杀你的这一条也计入。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "目标由裁判确认，结算前仅技能发动者与裁判可见。按裁判登记的真实击杀事件结算；平分后每条双方各 +0.75 分，保留小数。只平分本项操纵加分，基础名次积分、其他技能分与裁判修正不参与。鹦鹉复制时以鹦鹉为主体；上帝借用时以共生者为主体，首局仅第 9 回合起的击杀生效，无有效击杀仍扣 1.5 分。每位接收者的操纵技能分分别处理巨型免疫、玄甲回响与反弹。",
            "after": "结算前仅发动者与裁判可见目标。按真实击杀结算，平分后每条双方各 +0.75 分；只平分本项操纵加分。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "操纵技能分按每位接收者分别处理巨型免疫、玄甲和反弹，目标保密、真实击杀及整局平分条件不变。\n操纵目标后来受到巨型保护时，其保护窗口内的击杀不计入操纵。\n首局上帝借用只统计第 9 回合起的有效击杀；该生效窗口内无有效击杀仍扣 1.5 分。"
          }
        ],
        "revisionId": "animal-25-commit-cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "record",
          "label": "修订记录作者",
          "description": "此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。",
          "sourceUrl": "https://github.com/PinkYuDeer/hearthstone-menagerie/commit/cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175"
        }
      }
    ],
    "pending": [
      {
        "field": "最终优化者",
        "reason": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。 Git 提交者、提案提交者和参与评论者不直接等同最终优化者，需补充明确署名或确认。"
      }
    ]
  },
  "26": {
    "author": {
      "name": "鲍勃救我#5339",
      "description": "提出「毒液飞溅」的新动物议题，已采纳并应用。",
      "status": "confirmed",
      "sourceUrl": "/discussions?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27"
    },
    "optimizer": {
      "name": "待确认",
      "description": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。",
      "status": "pending",
      "sourceUrl": "/discussions?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "河豚交互说明整理",
        "before": "河豚爆炸不直接产生动物技能分；按爆炸前即时名次登记出局，已出局者保留原名次，幸存者按后续比赛结果排名。\n反弹作用于河豚技能主体时，仅将其余爆炸出局者倒序登记；作用于其他存活选手时，使该选手在爆炸中幸存。两种效果可同时生效；熊免疫爆炸，多名幸存者继续游戏。多层反弹按既有顺序处理，奇数层反转、偶数层恢复。\n鹦鹉复制或上帝借用河豚时，仍由实际技能主体被击杀触发；首局上帝按第 9 回合起的生效时点处理。",
        "after": "爆炸不直接产生动物技能分。按爆炸前的即时名次登记出局，已出局者保留原名次，幸存者按后续比赛结果排名。\n臭鼬「反弹」作用于本技能主体时，仅将其余爆炸出局者倒序登记；作用于其他存活选手时，使该选手在爆炸中幸存。两种效果可同时生效。熊「巨型」免疫爆炸，多名幸存者继续游戏；多层臭鼬「反弹」按既有顺序处理，奇数层反转、偶数层恢复。\n通过鹦鹉「复制」或上帝「共生」取得本技能时，仍由实际技能主体被击杀触发；首局上帝「共生」按第 9 回合起的生效时点处理。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "河豚爆炸不直接产生动物技能分；按爆炸前即时名次登记出局，已出局者保留原名次，幸存者按后续比赛结果排名。\n反弹作用于河豚技能主体时，仅将其余爆炸出局者倒序登记；作用于其他存活选手时，使该选手在爆炸中幸存。两种效果可同时生效；熊免疫爆炸，多名幸存者继续游戏。多层反弹按既有顺序处理，奇数层反转、偶数层恢复。\n鹦鹉复制或上帝借用河豚时，仍由实际技能主体被击杀触发；首局上帝按第 9 回合起的生效时点处理。",
            "after": "爆炸不直接产生动物技能分。按爆炸前的即时名次登记出局，已出局者保留原名次，幸存者按后续比赛结果排名。\n臭鼬「反弹」作用于本技能主体时，仅将其余爆炸出局者倒序登记；作用于其他存活选手时，使该选手在爆炸中幸存。两种效果可同时生效。熊「巨型」免疫爆炸，多名幸存者继续游戏；多层臭鼬「反弹」按既有顺序处理，奇数层反转、偶数层恢复。\n通过鹦鹉「复制」或上帝「共生」取得本技能时，仍由实际技能主体被击杀触发；首局上帝「共生」按第 9 回合起的生效时点处理。"
          }
        ],
        "revisionId": "animal-26-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1013",
        "date": "2026-10-12T19:21:02.196Z",
        "dateKind": "议题应用记录时间",
        "summary": "新增河豚：被其他玩家击杀立即终局；自杀不触发，反弹时存活者倒序、熊第一",
        "before": "",
        "after": "被其他玩家击杀时立即结算；自杀不触发。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：河豚 · 鲍勃救我#5339",
            "url": "/discussions?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27",
            "kind": "proposal",
            "author": "鲍勃救我#5339"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "毒液飞溅"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "被其他玩家击杀时立即结算；自杀不触发。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "跟你们爆了！"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "进入对局自动生效。被其他玩家真实击杀时立即结束本局，并按该时刻裁判确认的名次结算；自杀不触发。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "裁判登记真实击杀与回合，触发后确认发动前即时名次，自动登记终局出局顺序。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "河豚的终局效果不产生动物技能分；按发动前即时名次给仍在场玩家登记终局名次，已出局者保留原名次。\n臭鼬反弹河豚时，存活选手按当时名次倒序结算，熊受巨型免疫，不受倒序影响并直接列为第 1 名；反弹本身不递归。\n鹦鹉复制或上帝借用河豚时，仍由实际技能主体被击杀触发；首局上帝按第 9 回合起的生效时点处理。"
          }
        ],
        "revisionId": "animal-26-proposal-4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27",
        "revisionAuthor": {
          "name": "鲍勃救我#5339",
          "names": [
            "鲍勃救我#5339"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27"
        }
      }
    ],
    "pending": [
      {
        "field": "最终优化者",
        "reason": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。 Git 提交者、提案提交者和参与评论者不直接等同最终优化者，需补充明确署名或确认。"
      }
    ]
  },
  "27": {
    "author": {
      "name": "木意#51658",
      "description": "提出「苟活加分」的新动物议题，已采纳并应用。",
      "status": "confirmed",
      "sourceUrl": "/discussions?topic=c27fbf3a-6a9b-4928-be63-2864a3bcd1f1"
    },
    "optimizer": {
      "name": "待确认",
      "description": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。",
      "status": "pending",
      "sourceUrl": "/discussions?topic=c27fbf3a-6a9b-4928-be63-2864a3bcd1f1"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-14",
        "dateKind": "图鉴资料修订日期",
        "summary": "狗交互说明整理",
        "before": "苟活加分属于动物技能分，接收者受熊的巨型免疫、乌龟玄甲与臭鼬反弹规则影响。\n复制或借用狗时，实际技能主体仍是存活者本人；每场战斗只计一次。\n可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。",
        "after": "苟活加分属于动物技能分，按接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」。\n通过鹦鹉「复制」或上帝「共生」取得苟活加分时，实际技能主体仍是存活者本人；每场战斗只计一次。\n可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "苟活加分属于动物技能分，接收者受熊的巨型免疫、乌龟玄甲与臭鼬反弹规则影响。\n复制或借用狗时，实际技能主体仍是存活者本人；每场战斗只计一次。\n可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。",
            "after": "苟活加分属于动物技能分，按接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」与臭鼬「反弹」。\n通过鹦鹉「复制」或上帝「共生」取得苟活加分时，实际技能主体仍是存活者本人；每场战斗只计一次。\n可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。"
          }
        ],
        "revisionId": "animal-27-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        }
      },
      {
        "version": "1013",
        "date": "2026-10-12T19:21:02.196Z",
        "dateKind": "议题应用记录时间",
        "summary": "新增狗：可被击杀却存活一场战斗，额外 +1 分",
        "before": "",
        "after": "处于可被击杀状态却存活过一场战斗，+1 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：狗 · 木意#51658",
            "url": "/discussions?topic=c27fbf3a-6a9b-4928-be63-2864a3bcd1f1",
            "kind": "proposal",
            "author": "木意#51658"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "introduced",
        "diffs": [
          {
            "label": "技能名称",
            "field": "skill",
            "before": "",
            "after": "苟活加分"
          },
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "处于可被击杀状态却存活过一场战斗，+1 分。"
          },
          {
            "label": "核心介绍",
            "field": "effect",
            "before": "",
            "after": "濒死存活，额外 +1"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "进入对局自动生效"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "进入对局自动生效。在一场战斗开始时已处于可被击杀状态，却在战斗结束后存活，结算时 +1 分；每回合最多计一次。"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "局中登记可被击杀状态与战斗结果，由裁判核对；仅真实存活的战斗计入。"
          },
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "",
            "after": "苟活加分属于动物技能分，接收者受熊的巨型免疫、乌龟玄甲与臭鼬反弹规则影响。\n复制或借用狗时，实际技能主体仍是存活者本人；每场战斗只计一次。\n可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。"
          }
        ],
        "revisionId": "animal-27-proposal-c27fbf3a-6a9b-4928-be63-2864a3bcd1f1",
        "revisionAuthor": {
          "name": "木意#51658",
          "names": [
            "木意#51658"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。",
          "sourceUrl": "/discussions?topic=c27fbf3a-6a9b-4928-be63-2864a3bcd1f1"
        }
      }
    ],
    "pending": [
      {
        "field": "最终优化者",
        "reason": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。 Git 提交者、提案提交者和参与评论者不直接等同最终优化者，需补充明确署名或确认。"
      }
    ]
  },
  "28": {
    "author": {
      "name": "被炸的鱼#5688",
      "names": [
        "被炸的鱼#5688"
      ],
      "description": "锦鲤「好运来」议题作者。",
      "status": "confirmed",
      "sourceUrl": "/discussions?topic=5176a380-e97c-4dd8-a267-604956d9af9a",
      "sourceKind": "proposal",
      "sourceVersion": "1013"
    },
    "optimizer": {
      "name": "待确认",
      "names": [],
      "description": "历史记录未保留最终定稿或优化者署名，归属待确认。",
      "status": "pending",
      "sourceUrl": "/discussions?topic=5176a380-e97c-4dd8-a267-604956d9af9a",
      "sourceKind": "proposal",
      "sourceVersion": "1013"
    },
    "history": [
      {
        "version": "1013",
        "date": "2026-10-15",
        "dateKind": "议题应用记录时间",
        "summary": "新增锦鲤：好运来按两颗骰子结算",
        "before": "",
        "after": "赛后由服务器掷两颗骰子并向全场公开动画；第一颗 1–2 减分、3–6 加分，第二颗点数取一半；双六直接 +6 分。",
        "comparisonLabel": "核心机制一句话",
        "sources": [
          {
            "label": "意见来源：锦鲤 · 被炸的鱼#5688",
            "url": "/discussions?topic=5176a380-e97c-4dd8-a267-604956d9af9a",
            "kind": "proposal"
          }
        ],
        "certainty": "confirmed",
        "opinionStatus": "confirmed",
        "kind": "introduced",
        "revisionId": "topic-5176a380-e97c-4dd8-a267-604956d9af9a",
        "revisionAuthor": {
          "name": "被炸的鱼#5688",
          "names": [
            "被炸的鱼#5688"
          ],
          "status": "confirmed",
          "kind": "proposal",
          "label": "提案作者",
          "description": "锦鲤议题作者；最终优化者待确认。",
          "sourceUrl": "/discussions?topic=5176a380-e97c-4dd8-a267-604956d9af9a"
        },
        "diffs": [
          {
            "label": "核心机制一句话",
            "field": "brief",
            "before": "",
            "after": "赛后由服务器掷两颗骰子，第一颗定正负，第二颗决定半点数；双六直接 +6 分。"
          },
          {
            "label": "完整规则",
            "field": "rules",
            "before": "",
            "after": "服务器在赛后安全掷骰并向全场公开动画；第一颗 1–2 减分、3–6 加分，第二颗点数取一半；双六直接 +6 分。"
          },
          {
            "label": "发动时机",
            "field": "when",
            "before": "",
            "after": "局后申报"
          },
          {
            "label": "登记说明",
            "field": "note",
            "before": "",
            "after": "发动后由服务器生成并锁定两颗骰子，所有玩家观看动画和最终点数。"
          }
        ]
      },
      {
        "version": "1013",
        "date": "2026-10-15T08:00:01+08:00",
        "dateKind": "图鉴资料修订日期",
        "summary": "锦鲤交互说明整理",
        "before": "好运来分数按普通加减处理。",
        "after": "好运来属于动物技能分，自己得到的正负变化分别处理熊「巨型」、乌龟「玄甲回响」与臭鼬「反弹」。\n臭鼬「反弹」也可以反转锦鲤「好运来」的双六彩蛋：+6 变为 −6，臭鼬「反弹」获得反转后 −6 的一半；骰子点数与双六触发条件不变。\n通过鹦鹉「复制」或上帝「共生」取得好运来时，实际技能主体仍是共生者；首局共生在第 9 回合起的局后结算窗口生效。",
        "comparisonLabel": "动物交互说明",
        "sources": [],
        "certainty": "confirmed",
        "kind": "editorial",
        "editorialBatch": "2026-10-14-interactions",
        "editorialAuthor": "PinkYuDeer#5929",
        "revisionId": "animal-28-editorial-2026-10-14-interactions",
        "revisionAuthor": {
          "name": "PinkYuDeer#5929",
          "names": [
            "PinkYuDeer#5929"
          ],
          "status": "confirmed",
          "kind": "user-confirmation",
          "label": "资料整理作者",
          "description": "用户确认对本次图鉴交互说明整理负责的署名。",
          "sourceUrl": null
        },
        "diffs": [
          {
            "label": "动物交互",
            "field": "interactions",
            "before": "好运来分数按普通加减处理。",
            "after": "好运来属于动物技能分，自己得到的正负变化分别处理熊「巨型」、乌龟「玄甲回响」与臭鼬「反弹」。\n臭鼬「反弹」也可以反转锦鲤「好运来」的双六彩蛋：+6 变为 −6，臭鼬「反弹」获得反转后 −6 的一半；骰子点数与双六触发条件不变。\n通过鹦鹉「复制」或上帝「共生」取得好运来时，实际技能主体仍是共生者；首局共生在第 9 回合起的局后结算窗口生效。"
          }
        ]
      }
    ],
    "pending": [
      {
        "field": "最终优化者",
        "reason": "新动物提案已应用；历史记录未保留最终定稿或优化者署名，归属待确认。"
      }
    ]
  }
};

// Revision credits are independent of the animal's designer/optimizer credits.
// Proposal names were checked against the eight applied discussion records;
// commit names below were checked with `git show -s --format=%an <commit>`.
// A code-record author is never presented as the designer of the game rule.
(() => {
  const commitAuthors = {
    '3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077': 'PinkYuDeer',
    '92c3a3ff47f2da635da9625f6dae82de85c45677': 'PinkYuDeer',
    '2eff1231fab68033cc8b96e0bfa9333531889270': 'PinkYuDeer',
    'cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175': 'PinkYuDeer',
    '74e3f7799097af1fe3ad7de387aad35c61689739': 'PinkYuDeer',
    'd667b0d01870a18bd681f7dacfcf8aed3ed28ac9': 'PinkYuDeer',
    '5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a': 'PinkYuDeer',
    '2c0567b9b51584b47cd67ffadd17ebe8aeef34c4': 'PinkYuDeer',
    'd76e896dab99112618309d54457c1a279185ef0e': 'PinkYuDeer',
    'fc7c0c8196793c0d3ef91715ce08f6e86856a91b': 'PinkYuDeer',
    'bcac82788124adfca3103c62660a60efc96309f3': 'PinkYuDeer',
    '2c28cecca6f3d1ee06fbc54f04c7ec1e09b2f32a': 'PinkYuDeer',
    'bc43add8fd9ab00da9bd98a7859a32d856983c6b': 'PinkYuDeer',
  };
  const commitId = source => /^https:\/\/github\.com\/PinkYuDeer\/hearthstone-menagerie\/commit\/([0-9a-f]{40})$/.exec(source.url || '')?.[1];
  const topicId = source => /^\/discussions\?topic=([0-9a-f-]{36})$/.exec(source.url || '')?.[1];
  for (const [animalId, record] of Object.entries(window.ZOO_ANIMAL_HISTORY)) {
    for (const event of record.history) {
      // Current interactions now live in the encyclopedia. Keep historical
      // proposal, commit and PDF evidence, without the retiring manual links.
      event.sources = (event.sources || []).filter(source => !/^(?:https?:\/\/[^/]+)?\/manual\.html(?:\?[^#]*)?#animal-interaction-\d+$/i.test(source.url || ''));
      if (event.comparisonLabel === '一句话口号') event.comparisonLabel = '核心介绍';
      for (const diff of event.diffs || []) {
        if (diff.field === 'effect' || diff.label === '一句话口号') diff.label = '核心介绍';
      }
      const sources = event.sources;
      const proposals = sources.filter(source => source.kind === 'proposal' && topicId(source));
      const implementations = sources.filter(source => source.kind === 'implementation' && commitId(source));
      // IDs follow the original evidence, never array position, wording or the
      // currently displayed author. Preserve IDs when history is re-exported.
      const identity = event.kind === 'editorial' ? `editorial-${event.editorialBatch}`
        : event.pdfArchive ? `pdf-${event.pdfArchive}`
        : proposals.length ? `proposal-${topicId(proposals[0])}`
          : implementations.length ? `commit-${commitId(implementations[0])}`
            : `rules-${event.version}`;
      event.revisionId ||= `animal-${animalId}-${identity}`;
      if (event.revisionAuthor) continue;
      const proposalNames = [...new Set(proposals.map(source => source.author).filter(name => typeof name === 'string' && name.trim()))];
      const recordNames = [...new Set(implementations.map(source => commitAuthors[commitId(source)]).filter(Boolean))];
      if (event.kind === 'editorial' && event.editorialAuthor) {
        event.revisionAuthor = {
          name: event.editorialAuthor, names: [event.editorialAuthor], status: 'confirmed',
          kind: 'user-confirmation', label: '资料整理作者',
          description: '用户确认对本次图鉴交互说明整理负责的署名。', sourceUrl: null,
        };
      } else if (proposalNames.length) {
        event.revisionAuthor = {
          name: proposalNames.join('、'), names: proposalNames, status: 'confirmed',
          kind: 'proposal', label: '提案作者',
          description: '此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。',
          sourceUrl: proposals.find(source => proposalNames.includes(source.author)).url,
        };
      } else if (recordNames.length) {
        event.revisionAuthor = {
          name: recordNames.join('、'), names: recordNames, status: 'confirmed',
          kind: 'record', label: '修订记录作者',
          description: '此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。',
          sourceUrl: implementations.find(source => commitAuthors[commitId(source)]).url,
        };
      } else {
        event.revisionAuthor = {
          name: '待确认', names: [], status: 'pending', kind: 'unknown', label: '修订作者',
          description: '现有修订资料未保留可核实的作者署名，可通过反馈补充。',
          sourceUrl: null,
        };
      }
    }
  }
})();

// User-confirmed early revision authors and one introduction per animal.
(() => {
  const normalize = person => {
    if (!person) return;
    const fullId = name => name === 'PinkYuDeer' ? 'PinkYuDeer#5929' : name;
    if (person.name) person.name = person.name.split('、').map(fullId).join('、');
    if (person.names) person.names = person.names.map(fullId);
  };
  for (const record of Object.values(window.ZOO_ANIMAL_HISTORY)) {
    normalize(record.author);
    normalize(record.optimizer);
    for (const event of record.history) {
      if (event.pdfArchive || event.version === '1007') {
        event.revisionAuthor = {
          name: '念你一代宗师#51999', names: ['念你一代宗师#51999'],
          status: 'confirmed', kind: 'user-confirmation', label: '修订记录作者',
          description: '用户确认的早期规则修订记录作者。', sourceUrl: null,
        };
      }
      normalize(event.revisionAuthor);
    }
    const ordered = [...record.history].sort((a, b) => Number(a.version) - Number(b.version) ||
      (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));
    const origin = ordered[0];
    if (origin) {
      origin.kind = 'introduced';
      if (!origin.summary.includes('新增')) origin.summary += '新增';
    }
  }
})();
