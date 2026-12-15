import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('rescue', {
  call: async (key: string, arg?: unknown) => {
    const result = await ipcRenderer.invoke('rescue', key, arg)
    if (result.error) throw new Error(result.error)
    return result.value
  },
  listen: (fn: (s: any) => void) => ipcRenderer.on('changed', (_, state) => fn(state)),
})
