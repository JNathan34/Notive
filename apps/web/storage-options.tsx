import type { ReactNode } from 'react'
import { Server } from 'lucide-react'
import type { Remote } from '../../packages/types/index.ts'

export const storageOptions = [
  {
    id: 'google',
    label: 'Google Drive',
    icon: (
      <svg viewBox="0 0 32 30" aria-hidden="true">
        <path fill="#0F9D58" d="M11 2L1 20l5 8L16 10z" />
        <path fill="#F6B704" d="M11 2h10l10 18H21z" />
        <path fill="#4285F4" d="M6 28l5-8h20l-5 8z" />
        <path fill="#188038" d="M11 2h10l-5 8z" />
        <path fill="#1967D2" d="M26 28l-5-8h10z" />
        <path fill="#137333" d="M1 20h10l-5 8z" />
      </svg>
    ),
  },
  {
    id: 'onedrive',
    label: 'OneDrive',
    icon: (
      <svg viewBox="0 0 32 24" aria-hidden="true">
        <path d="M5 11A11 11 0 0126 8L15 15Z" fill="#0364b8" />
        <path fill="#0078D4" d="M7 23a8.6 8.6 0 117-15l16 10-5 5z" />
        <path fill="#1490df" d="M14 12l8-3a7.5 7.5 0 115 14z" />
        <path fill="#28b7ef" d="M3 21l11-9 16 9q-1 2-6 2H8q-4 0-5-2" />
      </svg>
    ),
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    icon: (
      <svg viewBox="0 0 32 28" aria-hidden="true">
        <path
          fill="#0061ff"
          d="M8 0l8 5-8 5-8-5zm16 0l8 5-8 5-8-5zM8 10l8 5-8 5-8-5zm16 0l8 5-8 5-8-5zm-8 7l8 5-8 5-8-5z"
        />
      </svg>
    ),
  },
  { id: 'server', label: 'Self-hosted server', icon: <Server /> },
] satisfies { id: Remote; label: string; icon: ReactNode }[]
