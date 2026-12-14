import { createApp } from 'vue'
import './style.css'
import './motion.css'
import App from './App.vue'
import { watchMotionPreference } from './motion'

watchMotionPreference()

createApp(App).mount('#app')
