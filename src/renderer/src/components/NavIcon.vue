<script setup lang="ts">
import { useId } from 'vue'

const openingId = 'nav-inbox-opening-' + useId()
defineProps<{ name: 'home' | 'projects' | 'pending' | 'calendar' | 'drafts' | 'library' | 'customers' | 'removed' }>()
const icons = { home: 'inbox', projects: 'cube', pending: 'clock', calendar: 'event', drafts: 'edit', library: 'library', customers: 'customers', removed: 'restore' } as const
</script>

<!-- Each icon draws its closed (idle) form; the open (current page) form lives in motion.css so the two can morph. -->
<template>
  <svg :data-icon="icons[name]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <template v-if="name === 'home'">
      <clipPath :id="openingId"><rect x="0" y="0" width="24" height="13" /></clipPath>
      <path class="nav-fill" d="M3.5 13h4.1a1.4 1.4 0 0 1 1.3.9l.3.7a1.4 1.4 0 0 0 1.3.9h3a1.4 1.4 0 0 0 1.3-.9l.3-.7a1.4 1.4 0 0 1 1.3-.9h4.1v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
      <g :clip-path="`url(#${openingId})`"><path class="nav-inbox-letter" d="M8.5 13V8.75a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1V13M10.5 10.5h3" /></g>
      <path d="M7.4 4.5h9.2a2 2 0 0 1 1.9 1.4l2 7.1v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V13l2-7.1a2 2 0 0 1 1.9-1.4Z" />
      <path d="M3.5 13h4.1a1.4 1.4 0 0 1 1.3.9l.3.7a1.4 1.4 0 0 0 1.3.9h3a1.4 1.4 0 0 0 1.3-.9l.3-.7a1.4 1.4 0 0 1 1.3-.9h4.1" />
    </template>
    <template v-else-if="name === 'projects'">
      <path class="nav-fill" d="M3.75 7.35 12 12l8.25-4.65v9.3L12 21.25l-8.25-4.6Z" />
      <path class="nav-cube-flap-left" d="M3.75 7.35 L3.75 7.35 L12 2.75 L12 2.75" />
      <path class="nav-cube-flap-right" d="M20.25 7.35 L20.25 7.35 L12 2.75 L12 2.75" />
      <path d="m12 2.75 8.25 4.6v9.3L12 21.25l-8.25-4.6v-9.3L12 2.75Z" />
      <path d="M3.75 7.35 12 12l8.25-4.65M12 12v9.25" />
    </template>
    <template v-else-if="name === 'pending'">
      <circle class="nav-fill" cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="12" r="8.25" />
      <path class="nav-clock-minute" d="M12 12V7.25" />
      <path d="m12 12 3.25 2" />
    </template>
    <template v-else-if="name === 'calendar'">
      <rect class="nav-fill" x="3.5" y="5" width="17" height="15.5" rx="2" />
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M7.5 3v4m9-4v4m-13 3h17" />
      <path class="nav-calendar-check" pathLength="1" d="m9 15 2 2 4-4" />
    </template>
    <template v-else-if="name === 'drafts'">
      <path class="nav-fill" d="M5 7h7v14H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
      <path d="M12 21H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h7m-5 0V5a2 2 0 0 1 2-2h7" />
      <path class="nav-library-line" d="M6 18h3" pathLength="1" />
      <g class="nav-library-pen"><path d="m11 14 8-8 2 2-8 8-3 1 1-3Zm6-6 2 2" /></g>
    </template>
    <template v-else-if="name === 'customers'">
      <rect class="nav-fill" x="5" y="3.5" width="15" height="17" rx="2.5" />
      <rect x="5" y="3.5" width="15" height="17" rx="2.5" />
      <path d="M3 8h3M3 12h3M3 16h3M9.5 16.5c0-3.5 6.5-3.5 6.5 0" />
      <circle cx="12.75" cy="9.25" r="2" />
    </template>
    <template v-else-if="name === 'removed'">
      <path class="nav-fill" d="M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
      <path d="M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM3 3.5h18V8H3Z" />
      <path d="M8.5 13h5a2 2 0 0 1 0 4h-2M10.5 11l-2 2 2 2" />
    </template>
    <template v-else>
      <path class="nav-fill" d="M6 3.75h10a2 2 0 0 1 2 2v3.5L12.5 15l-1.6 5.25H6a2 2 0 0 1-2-2V5.75a2 2 0 0 1 2-2Z" />
      <path d="M10.5 20.25H6a2 2 0 0 1-2-2V5.75a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3.5M8 8h6M8 11.5h3" />
      <path class="nav-library-line" pathLength="1" d="M8 15h2.5" />
      <g class="nav-library-pen"><path d="m13 16 6.5-6.5 2 2L15 18l-3 1 1-3ZM18 11l2 2" /></g>
    </template>
  </svg>
</template>
