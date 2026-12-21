<template>
<header class="app-header">
    <RouterLink class="brand" to="/statistics" :aria-label="$tr(&quot;無塵衣穿戴檢查系統統計總覽&quot;)">
      <span class="brand-mark" aria-hidden="true">＋</span>
      <span class="brand-copy"><strong>{{ $tr("無塵衣穿戴檢查系統") }}</strong><small>Cleanroom Inspection</small></span>
    </RouterLink>
    <nav class="primary-nav" :aria-label="$tr(&quot;主要導覽&quot;)">
      <RouterLink v-for="link in links" :key="link.to" class="primary-nav__link" :to="link.to" :class="{ 'primary-nav__link--active': route.path === link.to || (link.to === '/history' && route.path.startsWith('/history/')) }">
        {{ $tr((link.label)) }}
      </RouterLink>
    </nav>
    <span class="connection-status"><i></i> {{ $tr("本機模式") }}</span>
  </header>
</template>

<script setup>
import { useRoute } from 'vue-router'

const route = useRoute()
const links = [
  { label: '統計總覽', to: '/statistics' },
  { label: '穿戴檢查', to: '/inspection' },
  { label: '歷史紀錄', to: '/history' },
  { label: '系統設定', to: '/settings' },
]
</script>

<style>
.app-header {
  height:82px;
  flex:none;
  padding:0 clamp(22px,5.2vw,88px);
  display:flex;
  align-items:center;
  gap:clamp(24px,4vw,72px);
  background:rgba(255,255,255,.88);
  border-bottom:1px solid var(--line);
  position:relative;
  z-index:2;
}

.brand {
  display:flex;
  align-items:center;
  gap:12px;
  white-space:nowrap;
}

.brand-mark {
  width:38px;
  height:38px;
  border-radius:12px;
  background:var(--green);
  color:white;
  display:grid;
  place-items:center;
  font-size:29px;
  font-weight:300;
  line-height:1;
}

.brand-copy {
  display:grid;
  gap:2px;
}

.brand-copy strong {
  font-size:15px;
  letter-spacing:.03em;
}

.brand-copy small {
  color:#91a09e;
  font-size:10px;
  letter-spacing:.14em;
  text-transform:uppercase;
}

.primary-nav {
  height:100%;
  display:flex;
  align-items:center;
  gap:clamp(18px,3vw,48px);
  margin-left:auto;
}

.primary-nav__link {
  height:100%;
  display:grid;
  place-items:center;
  color:#7b8988;
  font-size:15px;
  position:relative;
  white-space:nowrap;
}

.primary-nav__link--active {
  color:var(--green);
  font-weight:700;
}

.primary-nav__link--active:after {
  content:'';
  position:absolute;
  bottom:0;
  left:0;
  right:0;
  height:2px;
  background:var(--green);
  border-radius:2px 2px 0 0;
}

.connection-status {
  display:flex;
  align-items:center;
  gap:8px;
  color:#81908e;
  font-size:12px;
  white-space:nowrap;
}

.connection-status i {
  width:7px;
  height:7px;
  border-radius:50%;
  background:#53a98b;
  display:inline-block;
}

@media(max-width:900px) {
  .app-header {
    gap:20px;
    padding-inline:24px;
  }

  .primary-nav {
    gap:18px;
  }

  .connection-status {
    display:none;
  }
}

@media(max-width:640px) {
  .app-header {
    height:auto;
    min-height:70px;
    flex-wrap:wrap;
    padding:13px 18px 0;
    gap:5px;
  }

  .brand {
    margin-bottom:8px;
  }

  .brand-mark {
    width:34px;
    height:34px;
  }

  .brand-copy strong {
    font-size:13px;
  }

  .primary-nav {
    order:2;
    width:100%;
    height:42px;
    justify-content:space-between;
    gap:7px;
    margin:0;
  }

  .primary-nav__link {
    font-size:13px;
  }
}

@media(min-width:641px) and (max-width:760px) {
  .primary-nav {
    gap:12px;
  }

  .primary-nav__link {
    font-size:13px;
  }

  .brand-copy strong {
    font-size:13px;
  }
}
</style>
