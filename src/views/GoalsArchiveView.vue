<script setup>
/**
 * The archive — where an archived goal goes. Not "deleted": the row, its tasks,
 * its reads and its briefs are all still here, and `Restore` is one click.
 *
 * The list is the index's row, narrower: a title you can open, the count it
 * stopped at, its deadline, and the day it was archived. An archived goal is
 * still a page; this is how you find it once it leaves the index.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import DeleteGoalDialog from '@/components/goal/DeleteGoalDialog.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import GoalsSubnav from '@/components/goal/GoalsSubnav.vue'
import NavIcon from '@/components/NavIcon.vue'
import { countsOf, day } from '@/lib/goals'
import { plural } from '@/lib/transfer'
import { archivedGoals, deleteGoal, goals, loadGoals, restoreGoal } from '@/stores/goals'

const route = useRoute()

const pageError = ref('')
const restoring = ref('')
const restored = ref('')
const deleted = ref('')
const deleteTarget = ref(null)
const deleting = ref(false)
const deleteError = ref('')

const workspace = computed(() => String(route.params.workspace || ''))
const rows = computed(() => archivedGoals())
const link = (goal) => ({ name: 'goal', params: { workspace: workspace.value, id: goal.id } })

/** The briefs that belong only to this goal. One linked by another goal is not
    this delete's to remove, whatever the checkbox says. */
const ownBriefs = (goal) => [...new Set((goal?.tasks || []).map((task) => task.brief?.id).filter(Boolean))]
const targetBriefs = computed(() => {
  if (!deleteTarget.value) return []
  const elsewhere = new Set(
    goals.items.filter((goal) => goal.id !== deleteTarget.value.id).flatMap(ownBriefs),
  )
  return ownBriefs(deleteTarget.value).filter((brief) => !elsewhere.has(brief))
})
const targetKept = computed(() => {
  if (!deleteTarget.value) return 0
  const elsewhere = new Set(
    goals.items.filter((goal) => goal.id !== deleteTarget.value.id).flatMap(ownBriefs),
  )
  return ownBriefs(deleteTarget.value).filter((brief) => elsewhere.has(brief)).length
})

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value)
})

function openDelete(goal) {
  deleteTarget.value = goal
  deleteError.value = ''
}

async function confirmDelete({ purgeArtifacts }) {
  const goal = deleteTarget.value
  if (!goal) return
  deleting.value = true
  deleteError.value = ''
  try {
    await deleteGoal(goal.id, purgeArtifacts, workspace.value)
    deleted.value = goal.title
    restored.value = ''
    deleteTarget.value = null
  } catch (problem) {
    deleteError.value = problem?.message || 'The goal was not deleted.'
  } finally {
    deleting.value = false
  }
}

async function restore(goal) {
  restoring.value = goal.id
  pageError.value = ''
  restored.value = ''
  try {
    await restoreGoal(goal.id, workspace.value)
    restored.value = goal.title
  } catch (problem) {
    pageError.value = problem?.message || 'The goal was not restored.'
  } finally {
    restoring.value = ''
  }
}
</script>

<template>
  <div class="view detail-view goals-stage">
    <GoalBackdrop variant="sky" />
    <GoalsSubnav />
    <div class="goals-page">

      <header class="page-head">
        <div>
          <div class="board-eyebrow">
            Archive <b aria-hidden="true">·</b>
            {{ goals.loaded ? plural(rows.length, 'archived goal') : 'reading' }}
          </div>
          <h1>Archive</h1>
          <p class="page-sub">
            A goal leaves your list when it is archived. Its tasks, its reads and its briefs stay here —
            restoring puts it back exactly as it was.
          </p>
        </div>
      </header>

      <div v-if="deleted" class="notebar" role="status">
        <NavIcon name="goal" />
        <p><b>Deleted “{{ deleted }}”.</b> Its record and its own data are gone, and this cannot be undone.</p>
      </div>

      <div v-if="restored" class="notebar" role="status">
        <NavIcon name="goal" />
        <p>
          <b>Restored “{{ restored }}”.</b> It is back on your goals, with everything it had.
          <router-link :to="{ name: 'goals', params: { workspace } }">See your goals</router-link>
        </p>
      </div>

      <div v-if="pageError" class="errbar" role="status">
        <b>That goal was not restored.</b>
        <p>{{ pageError }}</p>
      </div>

      <div v-if="goals.error" class="errbar" role="status">
        <b>Could not read the archive.</b>
        <p>{{ goals.error }} The file is still on disk and nothing was changed.</p>
      </div>

      <div v-else-if="!goals.loaded" class="glist" aria-busy="true" aria-label="Reading the archive">
        <div v-for="n in 3" :key="n" class="arch-row"><span class="skel" :style="{ width: `${64 - n * 8}%`, height: '10px' }"></span></div>
      </div>

      <div v-else-if="!rows.length" class="blank">
        <NavIcon name="goal" />
        <h3>Nothing archived</h3>
        <p>
          Goals you archive land here instead of disappearing. Nothing on this page has been deleted —
          the file keeps every archived goal until you decide otherwise.
        </p>
        <div class="row">
          <router-link class="btn" :to="{ name: 'goals', params: { workspace } }">Back to your goals</router-link>
        </div>
      </div>

      <template v-else>
        <div class="arch-head" aria-hidden="true">
          <span>Goal</span><span>Tasks</span><span>Deadline</span><span></span>
        </div>
        <div class="arch-list">
          <div v-for="goal in rows" :key="goal.id" class="arch-row">
            <router-link class="nm" :to="link(goal)">
              <b :title="goal.title"
                ><i v-if="goal.appearance?.icon" class="gicon" aria-hidden="true">{{ goal.appearance.icon }}</i
                >{{ goal.title }}</b
              >
              <span>
                {{ goal.privacy === 'workspace' ? 'shared with the workspace' : 'private' }} ·
                archived {{ day(String(goal.archivedAt).slice(0, 10)) }} · {{ plural(countsOf(goal).all, 'task') }}
              </span>
            </router-link>
            <span class="cnt">
              {{ countsOf(goal).done }} of {{ countsOf(goal).all }}
              <template v-if="countsOf(goal).late"> · <b>{{ countsOf(goal).late }} late</b></template>
            </span>
            <span class="due">{{ day(goal.deadline) }}</span>
            <span class="arch-acts">
              <button class="btn btn-sm" type="button" :disabled="Boolean(restoring) || deleting" @click="restore(goal)">
                {{ restoring === goal.id ? 'Restoring…' : 'Restore' }}
              </button>
              <button class="btn btn-sm btn-danger" type="button" :disabled="deleting" @click="openDelete(goal)">
                Delete
              </button>
            </span>
          </div>
        </div>
        <p class="ctx-note goals-foot">
          Newest archive first. Restoring clears the archived date; the goal returns to the index with its
          tasks, reads and briefs, and nothing is duplicated.
        </p>
      </template>

      <DeleteGoalDialog
        :open="Boolean(deleteTarget)"
        :goal="deleteTarget"
        :briefs="targetBriefs"
        :kept-briefs="targetKept"
        :busy="deleting"
        :error="deleteError"
        @close="deleteTarget = null"
        @confirm="confirmDelete"
      />
    </div>
  </div>
</template>
