<script lang="ts">
  /*
   * Host content for one mark: a box per line, a value from the harness's context and a button
   * per action. Top-level elements only, so each lands directly in the mark's container and
   * takes presses on its own.
   */
  import { getContext } from 'svelte'

  import type { MarkSlotProps } from '../../lib/index.js'

  let { mark, blockArrows = false }: { mark: MarkSlotProps; blockArrows?: boolean } =
    $props()

  const appValue = getContext<string | undefined>('app-value') ?? 'missing'

  function onkeydown(e: KeyboardEvent): void {
    if (blockArrows && e.key === 'ArrowDown') e.preventDefault()
  }
</script>

{#each mark.rects as r, i (i)}
  <span
    class="line"
    data-testid="line-{mark.record.id}-{i}"
    style:position="absolute"
    style:left="{r.left}px"
    style:top="{r.top}px"
    style:width="{r.width}px"
    style:height="{r.height}px"
    style:background="rgb(255 200 0 / 0.4)"
  ></span>
{/each}
<span data-testid="app-value" data-state={mark.state} data-focused={String(mark.focused)}
  >{appValue}</span
>
{#each mark.actions as a (a.key)}
  <button
    type="button"
    tabindex={mark.tabbable ? 0 : -1}
    style:position="absolute"
    style:left="{a.key === 'Accept' ? 0 : 60}px"
    style:bottom="-20px"
    style:font-size="10px"
    onclick={() => a.run()}
    {onkeydown}>{a.label}</button
  >
{/each}
