// Synthetic test data. Never auto-loaded into a user's vault.
export function fieldAtlas() {
  const files: Record<string, string> = {
    'Field notes/Wetland survey.md': [
      '---',
      'aliases: [Marsh study]',
      'description: Observations from the northern transect',
      'tags: [fieldwork, wetlands]',
      'project_code: NE-27',
      '---',
      '# Wetland survey',
      '',
      'The waterline has fallen since our walk in [[October log]]. The reed beds now extend beyond the first marker.',
      '',
      '## What changed',
      '',
      'Seen from the ridge, the flooded meadow has split into two shallow pools. A narrow channel still connects them at the western edge.',
      '',
      '> [!NOTE] Next visit',
      '> Take a second reading at the north marker before noon.',
      '',
      '## Field checklist',
      '',
      '- [x] Record the water level',
      '- [ ] Photograph the western edge',
      '- [ ] Compare samples with [[Water quality]]',
      '',
      '## Related work',
      '',
      'See [[Site map]] and [[Survey methods]] for the route and sampling intervals.',
      '',
    ].join('\n'),
    'Projects/River restoration.md':
      '---\ntype: project\ntags: [project, fieldwork]\n---\n# River restoration\n\nRead [[Wetland survey]], [[Site map]], [[Habitat change]] and [[Survey methods]].\n\n- [ ] Review the spring records @due(2026-12-18)\n',
    'Projects/Species index.md':
      '# Species index\n\nStudies include [[Wetland survey]], [[Migratory birds]] and [[Habitat change]].',
    'Reference/Survey methods.md':
      '# Survey methods\n\nRepeat measurements at fixed intervals. See [[Wetland survey]] and [[Water quality]].',
    'Reference/Site map.md':
      '# Site map\n\nA loop around the northern slope. [[Survey methods]] [[River restoration]]',
    'Field notes/Water quality.md': '# Water quality\n\nSee [[Wetland survey]] and [[Survey methods]].',
    'Field notes/Habitat change.md':
      '# Habitat change\n\n#wetlands\n\n[[Water quality]] · [[Migratory birds]]',
    'Field notes/Migratory birds.md':
      '# Migratory birds\n\n#wetlands\n\n[[Species index]] [[October log]]',
    'Journal/October log.md':
      '\uFEFF---\r\nunknown: preserve-me\r\n---\r\n# October log\r\n\r\n[[Wetland survey]] [[Site map]]\r\n',
    'Maps/Overview.canvas': JSON.stringify({
      nodes: [
        {
          id: 'note',
          type: 'file',
          file: 'Field notes/Wetland survey.md',
          x: 0,
          y: 0,
          width: 380,
          height: 240,
        },
        { id: 'todo', type: 'text', text: 'Check water level', x: 480, y: 0, width: 250, height: 120 },
      ],
      edges: [{ id: 'relation', fromNode: 'note', toNode: 'todo' }],
    }),
    'Attachments/Readings.csv': 'date,level\n2026-10-12,4.2\n',
    '.obsidian/plugins/sample/main.js': 'window.testPluginExecuted=true',
  }
  const groups = [
    [
      'Forests',
      'Habitat change',
      [
        'Canopy cover',
        'Fern survey',
        'Old growth',
        'Pine seedlings',
        'Fallen timber',
        'Soil moisture',
        'Lichen map',
      ],
    ],
    [
      'Lakes',
      'Water quality',
      [
        'Water samples',
        'Lake profile',
        'Seasonal depth',
        'Sediment cores',
        'Shoreline map',
        'Surface temperature',
        'Clarity study',
        'Stream inlet',
      ],
    ],
    [
      'Birds',
      'Migratory birds',
      [
        'Spring arrivals',
        'Heron colony',
        'Swallow counts',
        'Flight paths',
        'Winter visitors',
        'Dawn chorus',
        'Nesting sites',
        'Wading birds',
      ],
    ],
    [
      'Climate',
      'October log',
      [
        'Precipitation',
        'Weather station',
        'Wind patterns',
        'Frost dates',
        'Rain gauges',
        'Monthly totals',
        'Flood record',
        'Early snow',
      ],
    ],
    [
      'Planning',
      'River restoration',
      [
        'Grant report',
        'Access permits',
        'Site visits',
        'Volunteer group',
        'Equipment list',
        'Project timeline',
        'Site brief',
        'Community meeting',
      ],
    ],
  ] as const
  for (const [folder, hub, items] of groups)
    for (const [i, item] of items.entries()) {
      files[folder + '/' + item + '.md'] =
        '# ' +
        item +
        '\n\n[[' +
        hub +
        ']] [[' +
        items[(i + 1) % items.length] +
        ']]\n\n#' +
        folder.toLowerCase()
    }
  return files
}
