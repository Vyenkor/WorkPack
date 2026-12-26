import { defineAsyncComponent, h, type AsyncComponentLoader, type Component } from 'vue'

// The modal title and close button stay in App so keyboard focus is available immediately.
function panel<T extends Component>(loader: AsyncComponentLoader<T>) {
  return defineAsyncComponent({
    loader,
    loadingComponent: {
      inheritAttrs: false,
      render: () => h('p', { role: 'status' }, '加载中…')
    },
    errorComponent: {
      inheritAttrs: false,
      render: () => h('p', { class: 'warning-banner', role: 'alert' }, '无法加载这部分内容，请重新启动 WorkPack。')
    }
  })
}

export const ReleaseNotes = panel(() => import('./ReleaseNotes.vue'))
export const LicenseDetails = panel(() => import('./LicenseDetails.vue'))
export const LinearSettings = panel(() => import('./LinearSettings.vue'))
export const SoftwareUpdate = panel(() => import('./SoftwareUpdate.vue'))
export const WorkspaceBackup = panel(() => import('./WorkspaceBackup.vue'))
