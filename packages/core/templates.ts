export const dateKey = (date = new Date()) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
export function guide(name: string) {
  return `# Welcome to ${name}

This is your first Markdown note. Choose **Edit** to change it, or create a new note with the plus button.

## Make a connection

Open [[My first idea]] to create a linked note. Then open **Graph** to see the two notes together. Type two opening brackets while editing to link an existing note.

## Try a few things

- [ ] Write down an idea
- [ ] Add a #topic to find it again
- [ ] Export a backup

> [!TIP]
> Press **Ctrl K** or **Command K** to find notes and commands.

## Keep your notes

This vault lives in your browser. Use **Export vault** to keep a verified ZIP of your Markdown and attachments somewhere safe.
`
}
export const templates: Record<string, string> = {
  'Daily planning': '# {{date}}\n\n## Priorities\n\n- [ ] \n\n## Notes\n\n## Reflection\n',
  'Weekly planning': '# {{week}}\n\n## Outcomes\n\n- [ ] \n\n## Notes\n\n## Review\n',
  'Monthly planning': '# {{month}}\n\n## Goals\n\n- [ ] \n\n## Milestones\n\n## Reflection\n',
  'Software project':
    '# {{title}}\n\n## Overview\n\n## Architecture\n\n## Stack and repository\n\n## Decisions\n\n## Known issues\n\n## Deployment\n\n## Next steps\n\n- [ ] \n',
  'College assignment':
    '# {{title}}\n\nCourse: {{course}}\n\n## Requirements\n\n- [ ] Submit @due({{deadline}})\n\n## References\n',
  'Revision notes': '# {{title}}\n\n## Key concepts\n\n## Questions to practise\n\n## Resources\n',
  'Meeting notes':
    '# {{title}}\n\n{{date}} · {{time}}\n\n## Participants\n\n## Decisions\n\n## Actions\n\n- [ ] \n',
  'Server documentation':
    '# {{title}}\n\n## Purpose\n\n## Services\n\n## Access policy\n\n## Backup and restore\n',
  Troubleshooting:
    '# {{title}}\n\n## Symptoms\n\n## Reproduction\n\n## Cause\n\n## Resolution\n\n## Verification\n',
  Research: '# {{title}}\n\n## Question\n\n## Evidence\n\n## Sources\n\n## Conclusions\n',
  Idea: '# {{title}}\n\n## Idea\n\n## Why it matters\n\n## Next experiment\n',
  'Personal goal': '# {{title}}\n\n## Motivation\n\n## Milestones\n\n- [ ] \n',
  'Project roadmap': '# {{title}}\n\n## Now\n\n- [ ] \n\n## Next\n\n## Later\n',
}
export function renderTemplate(template: string, values: Record<string, string>) {
  const now = new Date()
  const data: Record<string, string> = {
    date: dateKey(now),
    time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    ...values,
  }
  return template.replace(/\{\{([\w -]{1,64})\}\}/g, (match, k: string) =>
    Object.hasOwn(data, k) ? data[k] : match,
  )
}
