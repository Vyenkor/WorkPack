import licenseRaw from '../../../LICENSE?raw'
import noticeRaw from '../../../NOTICE?raw'

export type LicenseRun = {
  kind: 'text' | 'strong' | 'strongEm' | 'code'
  text: string
}

export type LicenseBlockItem = {
  kind: 'paragraph' | 'quote'
  runs: LicenseRun[]
}

export type LicenseSection = {
  heading: string
  blocks: LicenseBlockItem[]
}

export type LicenseVersionDocument = {
  title: string
  url?: string
  sections: LicenseSection[]
}

export type NoticeInfo = {
  requiredNotice: string
  commercialNote: string
}

function parseInlineRuns(text: string): LicenseRun[] {
  const normalized = text.replace(/\[([^\]]+)\]\(#[^)]+\)/g, '$1')
  const runs: LicenseRun[] = []
  const tokenPattern = /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  for (const match of normalized.matchAll(tokenPattern)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      runs.push({ kind: 'text', text: normalized.slice(lastIndex, index) })
    }
    const token = match[0]
    if (token.startsWith('***') && token.endsWith('***')) {
      runs.push({ kind: 'strongEm', text: token.slice(3, -3) })
    } else if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ kind: 'strong', text: token.slice(2, -2) })
    } else {
      runs.push({ kind: 'code', text: token.slice(1, -1) })
    }
    lastIndex = index + token.length
  }
  if (lastIndex < normalized.length) {
    runs.push({ kind: 'text', text: normalized.slice(lastIndex) })
  }
  return runs
}

export function parseLicenseMarkdown(raw: string): LicenseVersionDocument {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let title = ''
  let url: string | undefined
  const sections: LicenseSection[] = []
  let currentSection: LicenseSection | null = null
  let paragraphLines: string[] = []

  const flushParagraph = () => {
    if (!paragraphLines.length || !currentSection) {
      paragraphLines = []
      return
    }
    currentSection.blocks.push({ kind: 'paragraph', runs: parseInlineRuns(paragraphLines.join(' ')) })
    paragraphLines = []
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushParagraph()
      continue
    }
    if (line.startsWith('# ')) {
      flushParagraph()
      title = line.slice(2).trim()
      continue
    }
    if (!currentSection && /^<https?:\/\/[^>]+>$/.test(line)) {
      url = line.slice(1, -1)
      continue
    }
    if (line.startsWith('## ')) {
      flushParagraph()
      currentSection = { heading: line.slice(3).trim(), blocks: [] }
      sections.push(currentSection)
      continue
    }
    if (line.startsWith('> ')) {
      flushParagraph()
      if (currentSection) {
        currentSection.blocks.push({ kind: 'quote', runs: parseInlineRuns(line.slice(2).trim()) })
      }
      continue
    }
    if (currentSection) {
      paragraphLines.push(line)
    }
  }
  flushParagraph()

  return { title, url, sections }
}

export function parseNotice(raw: string): NoticeInfo {
  const lines = raw.replace(/\r\n/g, '\n').split('\n').map(line => line.trim()).filter(Boolean)
  const requiredIndex = lines.findIndex(line => line.startsWith('Required Notice:'))
  const requiredNotice = requiredIndex >= 0 ? lines[requiredIndex] : (lines[0] ?? '')
  const commercialNote = lines.filter((_, index) => index !== (requiredIndex >= 0 ? requiredIndex : 0)).join(' ')
  return { requiredNotice, commercialNote }
}

const zhDocument: LicenseVersionDocument = {
  title: 'PolyForm 非商业许可证 1.0.0',
  url: 'https://polyformproject.org/licenses/noncommercial/1.0.0',
  sections: [
    {
      heading: '接受条款',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '为了依据本条款获得任何许可，您必须同意本条款，且本条款同时构成您所获全部许可的严格义务与先决条件。' }]
        }
      ]
    },
    {
      heading: '版权许可',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '许可人授予您本软件的版权许可，允许您就本软件从事若无本许可则将侵犯许可人版权的任何符合许可目的之行为。但您仅可依据「分发许可」分发本软件，并仅可依据「修改与衍生作品许可」基于本软件作出修改或创作新作品。' }]
        }
      ]
    },
    {
      heading: '分发许可',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '许可人授予您一项额外的版权许可，允许您分发本软件的副本。您的分发许可涵盖将本软件连同依据「修改与衍生作品许可」所允许的修改及新作品一并分发。' }]
        }
      ]
    },
    {
      heading: '声明要求',
      blocks: [
        {
          kind: 'paragraph',
          runs: [
            { kind: 'text', text: '您必须确保从您处获得本软件任何部分副本的任何人，均同时获得本条款文本或上述条款网址，以及许可人随本软件提供的所有以 ' },
            { kind: 'code', text: 'Required Notice:' },
            { kind: 'text', text: ' 开头的纯文本行副本。例如：' }
          ]
        },
        {
          kind: 'quote',
          runs: [{ kind: 'text', text: 'Required Notice: Copyright Yoyodyne, Inc. (http://example.com)' }]
        }
      ]
    },
    {
      heading: '修改与衍生作品许可',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '许可人授予您一项额外的版权许可，允许您出于任何许可目的基于本软件作出修改并创作新作品。' }]
        }
      ]
    },
    {
      heading: '专利许可',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '许可人授予您本软件的专利许可，涵盖许可人有权许可或日后取得许可权、且您因使用本软件而本会构成侵权的各项专利权利要求。' }]
        }
      ]
    },
    {
      heading: '非商业用途',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '任何非商业目的均属于许可目的。' }]
        }
      ]
    },
    {
      heading: '个人使用',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '在不预期用于任何商业用途的前提下，出于增进公共知识的研究、实验与测试、个人学习、私人娱乐、业余项目、业余爱好或宗教活动而进行的个人使用，均属于基于许可目的之使用。' }]
        }
      ]
    },
    {
      heading: '非商业组织',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '任何慈善组织、教育机构、公共研究机构、公共安全或医疗卫生机构、环境保护组织或政府机构对本软件的使用，无论其资金来源或因资金而产生的义务如何，均属于基于许可目的之使用。' }]
        }
      ]
    },
    {
      heading: '合理使用',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '您依据法律可能对本软件享有“合理使用”权利。本条款不限制该等权利。' }]
        }
      ]
    },
    {
      heading: '无其他权利',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '本条款不允许您将您的任何许可分许可或转让给他人，亦不妨碍许可人向他人授予许可。本条款不默示授予任何其他许可。' }]
        }
      ]
    },
    {
      heading: '专利抗辩',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '若您提出任何书面主张，称本软件构成专利侵权或促成任何专利侵权，则依据本条款授予您的专利许可立即终止。若您的公司提出此类主张，则您代表贵公司工作所享有的专利许可立即终止。' }]
        }
      ]
    },
    {
      heading: '违约处理',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'text', text: '在您首次收到书面通知，指明您违反了本条款的任何规定或对本软件实施了超出许可范围的行为时，如您在收到通知后 32 天内完全遵守本条款并采取切实措施纠正既往违约行为，您的许可仍可继续有效。否则，您的全部许可立即终止。' }]
        }
      ]
    },
    {
      heading: '免责声明',
      blocks: [
        {
          kind: 'paragraph',
          runs: [{ kind: 'strongEm', text: '在法律允许的最大范围内，本软件按“现状”提供，不附带任何明示或默示的保证或条件；无论基于何种法律请求权，许可人均不对因本条款或本软件的使用或性质而引起的任何损害承担责任。' }]
        }
      ]
    },
    {
      heading: '定义',
      blocks: [
        {
          kind: 'paragraph',
          runs: [
            { kind: 'strong', text: '许可人' },
            { kind: 'text', text: ' 指提供本条款的个人或实体，' },
            { kind: 'strong', text: '本软件' },
            { kind: 'text', text: ' 指许可人依据本条款提供的软件。' }
          ]
        },
        {
          kind: 'paragraph',
          runs: [
            { kind: 'strong', text: '您' },
            { kind: 'text', text: ' 指同意本条款的个人或实体。' }
          ]
        },
        {
          kind: 'paragraph',
          runs: [
            { kind: 'strong', text: '您的公司' },
            { kind: 'text', text: ' 指您所任职的任何法律实体、独资企业或其他组织，以及对该组织拥有控制权、受其控制或与其处于共同控制之下的所有组织。' },
            { kind: 'strong', text: '控制' },
            { kind: 'text', text: ' 指拥有某实体实质上的全部资产，或通过投票、合同或其他方式决定其管理与政策的权力。控制可以是直接的，也可以是间接的。' }
          ]
        },
        {
          kind: 'paragraph',
          runs: [
            { kind: 'strong', text: '您的许可' },
            { kind: 'text', text: ' 指依据本条款授予您的全部许可。' }
          ]
        },
        {
          kind: 'paragraph',
          runs: [
            { kind: 'strong', text: '使用' },
            { kind: 'text', text: ' 指您对本软件实施的任何需要用到您任一许可的行为。' }
          ]
        }
      ]
    }
  ]
}

export const LICENSE_INFO = {
  name: 'PolyForm Noncommercial License 1.0.0',
  url: 'https://polyformproject.org/licenses/noncommercial/1.0.0',
  notice: parseNotice(noticeRaw),
  commercialNoteZh: '如需商业授权，请通过 GitHub 联系 WorkPack 维护者。',
  en: parseLicenseMarkdown(licenseRaw),
  zh: zhDocument
} as const
