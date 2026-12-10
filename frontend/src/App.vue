<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">测绘外业记录</h1>
      <nav class="nav-list">
        <a
          v-for="item in navItems"
          :key="item.path"
          :href="item.path"
          class="nav-item"
          :class="{ 'router-link-active': item.path === path }"
          @click="routeLink(item.path).onClick"
        >
          {{ item.label }}
        </a>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记测区控制点与观测手簿，管理仪器台账与坐标转换，生成测绘成果报告。</span>
      </header>
      <component :is="view" :key="path" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, h } from 'vue'

import { MODULES } from '@/data/modules'
import { moduleKeyOf, routeLink, useRoutePath } from '@/router'
import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const path = useRoutePath()
const view = computed(() => {
  const moduleKey = moduleKeyOf(path.value)
  return moduleKey ? () => h(WorkbenchView, { moduleKey }) : Overview
})

const navItems = [
  { label: '运营概览', path: '/' },
  ...MODULES.map(({ key, name }) => ({ label: name, path: `/${key}` })),
]
</script>
