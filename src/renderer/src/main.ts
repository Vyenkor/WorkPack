import { createApp } from 'vue'
import './style.css'
import './motion.css'
import App from './App.vue'
import { trackInputModality, watchMotionPreference } from './motion'

watchMotionPreference()
trackInputModality()

createApp(App).mount('#app')
