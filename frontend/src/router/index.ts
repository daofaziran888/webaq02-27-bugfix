import { ref } from 'vue'

// 18 个业务模块共用一个工作台，侧栏只需要在模块间切换。
// 首载只带工作台本身，做一层极轻的 pushState 路由，避免为静态侧栏拖入整包路由库。
const currentPath = ref(typeof window === 'undefined' ? '/' : window.location.pathname)

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    currentPath.value = window.location.pathname
  })
}

export function useRoutePath() {
  return currentPath
}

export function navigate(path: string): void {
  if (path === currentPath.value) return
  window.history.pushState(null, '', path)
  currentPath.value = path
}

/** 从路径里取模块 key；根路径返回空串。 */
export function moduleKeyOf(path: string): string {
  return path.split('/').filter(Boolean)[0] ?? ''
}

/** 工作台侧栏与页内链接统一走这里，保持 <a href> 的可访问性。 */
export function routeLink(path: string) {
  return {
    href: path,
    onClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(path)
    },
  }
}
