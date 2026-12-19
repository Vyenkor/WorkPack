import { createApp, h, ref } from 'vue'
import './style.css'
import './motion.css'
import App from './App.vue'
import { trackInputModality, watchMotionPreference } from './motion'

watchMotionPreference()
trackInputModality()

// A restored copy can share every record ID with the previous workspace. Discard the old page state.
createApp({
  setup() {
    const epoch = ref(0)
    const notice = ref('')
    function switchWorkspace(message: string) {
      notice.value = message
      epoch.value++
    }
    return () => h(App, { key: epoch.value, workspaceNotice: notice.value, onWorkspaceChanged: switchWorkspace })
  }
}).mount('#app')
