import { defineComponent } from "vue";
import { provideVaLocale } from "./useVaCopy";
import type { VaMessagesOverride } from "./zh-CN";

/**
 * 渲染无关（renderless）的文案目录 Provider。
 *
 * ```vue
 * <VaLocaleProvider :messages="enUS">
 *   <App />
 * </VaLocaleProvider>
 * ```
 *
 * 传部分键即局部覆盖，未覆盖键回退 zh-CN 默认。
 */
export const VaLocaleProvider = defineComponent({
  name: "VaLocaleProvider",
  props: {
    messages: {
      type: Object as () => VaMessagesOverride,
      default: () => ({}),
    },
  },
  setup(props, { slots }) {
    provideVaLocale(() => props.messages);
    return () => slots.default?.();
  },
});
