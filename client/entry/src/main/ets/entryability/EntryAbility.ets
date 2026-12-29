import { UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

// 应用主 Ability：创建窗口后加载 Index 页面作为入口。
export default class EntryAbility extends UIAbility {
  onWindowStageCreate(windowStage: window.WindowStage): void {
    try {
      windowStage.loadContent('pages/Index');
    } catch (e) {
      console.error('loadContent failed: ' + JSON.stringify(e));
    }
  }
}
