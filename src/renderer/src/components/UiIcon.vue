<script setup lang="ts">
defineProps<{ name: 'archive' | 'person' | 'filter-clear' | 'inbox' | 'cube' | 'library' | 'project' | 'clock' | 'event' | 'back' | 'forward' | 'sidebar' | 'sidebar-collapsed' | 'check' | 'plus' | 'search' | 'file' | 'info' | 'warning' | 'error' | 'close' | 'settings' | 'chevron-down' | 'chevrons-up-down' | 'more' | 'copy' | 'edit' | 'arrow' | 'upload' | 'news' | 'license' | 'external' | 'refresh' | 'chevrons-up' | 'chevrons-down' | 'restore' | 'trash' }>()
</script>

<template>
  <svg :data-icon="name" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <template v-if="name === 'person'"><circle cx="12" cy="7" r="3.75" /><path d="M4.5 20c0-4 3-6.5 7.5-6.5s7.5 2.5 7.5 6.5" /></template>
    <path v-else-if="name === 'archive'" d="M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM3 3.5h18V8H3ZM9.5 12h5" />
    <template v-else-if="name === 'restore'">
      <path d="M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM3 3.5h18V8H3Z" />
      <path d="M8.5 13h5a2 2 0 0 1 0 4h-2M10.5 11l-2 2 2 2" />
    </template>
    <path v-else-if="name === 'filter-clear'" d="M10 19.5V13L3 4h18l-7 9v2M10 19.5l3 1.5m3-5 5 5m0-5-5 5" />
    <path v-else-if="name === 'refresh'" d="M20 4v6h-6m6 0a8.25 8.25 0 1 0-.8 6" />
    <path v-else-if="name === 'trash'" d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7" />
    <path v-else-if="name === 'chevrons-up'" d="m6 11 6-6 6 6M6 19l6-6 6 6" />
    <path v-else-if="name === 'chevrons-down'" d="m6 5 6 6 6-6M6 13l6 6 6-6" />
    <template v-else-if="name === 'inbox'">
      <path d="M7.4 4.5h9.2a2 2 0 0 1 1.9 1.4l2 7.1v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V13l2-7.1a2 2 0 0 1 1.9-1.4Z" />
      <path d="M3.5 13h4.1a1.4 1.4 0 0 1 1.3.9l.3.7a1.4 1.4 0 0 0 1.3.9h3a1.4 1.4 0 0 0 1.3-.9l.3-.7a1.4 1.4 0 0 1 1.3-.9h4.1" />
    </template>
    <template v-else-if="name === 'cube'">
      <path d="m12 2.75 8.25 4.6v9.3L12 21.25l-8.25-4.6v-9.3L12 2.75Z" />
      <path d="M3.75 7.35 12 12l8.25-4.65M12 12v9.25" />
    </template>
    <template v-else-if="name === 'library'">
      <path d="M10.5 20.25H6a2 2 0 0 1-2-2V5.75a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3.5M8 8h6M8 11.5h3" />
      <path d="m13 16 6.5-6.5 2 2L15 18l-3 1 1-3ZM18 11l2 2" />
    </template>
    <template v-else-if="name === 'more'"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></template>
    <template v-else-if="name === 'copy'"><rect x="4" y="7" width="12" height="14" rx="2" /><path d="M8 7V3h12v14h-4" /></template>
    <template v-else-if="name === 'edit'"><path d="m15 4 5 5-11 11-6 1 1-6zM13 6l5 5" /></template>
    <template v-else-if="name === 'arrow'"><path d="M4 12h16m-6-6 6 6-6 6" /></template>
    <template v-else-if="name === 'upload'"><path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6" /></template>
    <template v-else-if="name === 'project'">
      <path d="M3.5 7a2 2 0 0 1 2-2h4.2l1.8 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M3.5 10h17" />
    </template>
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5v5l3.25 2" />
    </template>
    <template v-else-if="name === 'event'">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3.5v3M16 3.5v3M4 9.5h16M8 14h3M8 17h6" />
    </template>
    <template v-else-if="name === 'back'">
      <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
    </template>
    <template v-else-if="name === 'forward'">
      <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
    </template>
    <template v-else-if="name === 'sidebar' || name === 'sidebar-collapsed'">
      <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
      <rect class="sidebar-mark" x="6" y="7.5" width="4.5" height="9" rx="1.1" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'settings'">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
      <circle cx="12" cy="12" r="3" />
    </template>
    <template v-else-if="name === 'news'">
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="9" ry="4.2" transform="rotate(-45 12 12)" />
      <path d="M5.64 5.64 18.36 18.36" />
    </template>
    <template v-else-if="name === 'license'">
      <path d="M12 3v17M7 20h10M5 7h14" />
      <path d="m6 7-3 7a3.2 3.2 0 0 0 6 0L6 7Zm12 0-3 7a3.2 3.2 0 0 0 6 0l-3-7Z" />
    </template>
    <template v-else-if="name === 'external'">
      <path d="M14 4h6v6M10 14 20 4M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
    </template>
    <template v-else-if="name === 'chevron-down'">
      <path d="m6 9 6 6 6-6" />
    </template>
    <template v-else-if="name === 'chevrons-up-down'">
      <path d="m7.5 9.5 4.5-4.5 4.5 4.5M7.5 14.5 12 19l4.5-4.5" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="m4.5 12 5 5 10-10" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="10.75" cy="10.75" r="6.75" />
      <path d="m16 16 4.25 4.25" />
    </template>
    <template v-else-if="name === 'file'">
      <path d="M6 3.5h8l4 4V20H6zM14 3.5V8h4M9 12h6M9 15.5h6" />
    </template>
    <template v-else-if="name === 'info'">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 11v5M12 8h.01" />
    </template>
    <template v-else-if="name === 'warning'">
      <path d="M10.4 4.6a1.8 1.8 0 0 1 3.2 0l7 13.1a1.7 1.7 0 0 1-1.5 2.5H4.9a1.7 1.7 0 0 1-1.5-2.5zM12 9v5M12 17h.01" />
    </template>
    <template v-else-if="name === 'close'">
      <path d="M5 5l14 14M19 5 5 19" />
    </template>
    <template v-else>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5v6M12 17h.01" />
    </template>
  </svg>
</template>
