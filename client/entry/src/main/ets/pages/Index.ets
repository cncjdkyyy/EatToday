import { webview } from '@kit.ArkWeb';
import { preferences } from '@kit.ArkData';
import { pasteboard } from '@kit.BasicServicesKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';

class HarmonyBridge {
  copyText(text: string): void {
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
      pasteboard.getSystemPasteboard().setDataSync(data);
    } catch (e) {
      console.error('copy failed: ' + JSON.stringify(e));
    }
  }

  onPageChange(page: string): void {
    const idx = ['personal', 'group', 'health', 'me'].indexOf(page);
    if (idx >= 0) {
      AppStorage.setOrCreate('nativeTab', idx);
    }
  }
}

@Entry
@Component
struct Index {
  @State address: string = '';
  @State pageUrl: string = '';
  @State active: boolean = false;
  @State message: string = '';
  @State error: string = '';
  @StorageLink('nativeTab') tab: number = 0;
  controller: webview.WebviewController = new webview.WebviewController();
  private bridge: HarmonyBridge = new HarmonyBridge();
  private pref: preferences.Preferences | null = null;
  labels: string[] = ['个人选餐', '多人选餐', '健康管理', '我的'];
  pages: string[] = ['personal', 'group', 'health', 'me'];

  async aboutToAppear(): Promise<void> {
    AppStorage.setOrCreate('nativeTab', 0);
    try {
      webview.WebviewController.setWebDebuggingAccess(true);
    } catch (e) {
      console.error('debug access: ' + JSON.stringify(e));
    }
    try {
      const ctx = this.getUIContext().getHostContext();
      if (ctx) {
        this.pref = await preferences.getPreferences(ctx, 'eat_today');
        const last = await this.pref.get('address', '') as string;
        if (last) {
          this.address = last;
        }
      }
    } catch (e) {
      console.error('load address: ' + JSON.stringify(e));
    }
  }

  onBackPress(): boolean {
    if (!this.active) {
      return false;
    }
    try {
      if (this.controller.accessBackward()) {
        this.controller.backward();
        return true;
      }
    } catch (e) {
      console.error('back: ' + JSON.stringify(e));
    }
    this.active = false;
    this.controller = new webview.WebviewController();
    this.tab = 0;
    AppStorage.setOrCreate('nativeTab', 0);
    return true;
  }

  private normalize(text: string): string {
    let s = text.trim();
    if (s && !/^https?:\/\//i.test(s)) {
      s = 'http://' + s;
    }
    return s.replace(/\/+$/, '');
  }

  private async saveAddress(value: string): Promise<void> {
    try {
      if (this.pref) {
        await this.pref.put('address', value);
        await this.pref.flush();
      }
    } catch (e) {
      console.error('save address: ' + JSON.stringify(e));
    }
  }

  private hideWebNav(): void {
    this.controller.runJavaScript(
      "const n=document.querySelector('nav');if(n){n.style.display='none';}"
    ).catch(() => {});
  }

  private openUrl(): void {
    const url = this.normalize(this.address);
    if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(url)) {
      this.message = '请填写完整的服务器地址，如 http://192.168.1.20:8000';
      return;
    }
    this.address = url;
    this.pageUrl = url + '/?v=' + Date.now();
    this.message = '';
    this.error = '';
    this.active = true;
    this.tab = 0;
    AppStorage.setOrCreate('nativeTab', 0);
    this.saveAddress(url);
  }

  private pickImage(result: FileSelectorResult): void {
    const photoPicker = new photoAccessHelper.PhotoViewPicker();
    const options = new photoAccessHelper.PhotoSelectOptions();
    options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
    options.maxSelectNumber = 1;
    photoPicker.select(options).then((res: photoAccessHelper.PhotoSelectResult) => {
      const uris = res.photoUris;
      result.handleFileList(uris && uris.length ? [uris[0]] : []);
    }).catch(() => {
      result.handleFileList([]);
    });
  }

  build() {
    Column() {
      if (!this.active) {
        Text('今天吃啥').fontSize(34).fontWeight(FontWeight.Bold).fontColor('#175845')
        Text('连接同一局域网中的课程服务器').margin(16)
        TextInput({ text: this.address, placeholder: 'http://电脑地址:8000' })
          .onChange((value: string) => { this.address = value.trim() })
          .onSubmit(() => { this.openUrl(); })
        Text('例：http://192.168.1.20:8000，需先启动电脑后端并放行 8000 端口')
          .fontSize(12).fontColor('#6d8579').margin({ top: 8 })
        Button('进入应用').backgroundColor('#175845').margin(20)
          .onClick(() => { this.openUrl(); })
        Text(this.message).fontColor('#A14622')
      } else {
        Row() {
          Button('切换服务').onClick(() => {
            this.active = false;
            this.tab = 0;
            AppStorage.setOrCreate('nativeTab', 0);
            this.error = '';
            this.controller = new webview.WebviewController();
          })
          Button('重新加载').onClick(() => {
            this.error = '';
            this.tab = 0;
            AppStorage.setOrCreate('nativeTab', 0);
            try {
              this.controller.refresh();
            } catch (e) {
              console.error('refresh: ' + JSON.stringify(e));
            }
          })
        }.width('100%').justifyContent(FlexAlign.SpaceBetween)

        Stack() {
          Web({ src: this.pageUrl, controller: this.controller })
            .javaScriptAccess(true)
            .domStorageAccess(true)
            .onPageBegin(() => { this.error = ''; })
            .onPageEnd(() => { this.hideWebNav(); })
            .onErrorReceive((event) => {
              if (event) {
                this.error = '无法连接服务器，请确认电脑已启动后端、手机与电脑在同一局域网，并允许 8000 端口。';
              }
            })
            .onShowFileSelector((event) => {
              this.pickImage(event.result);
              return true;
            })
            .javaScriptProxy({
              object: this.bridge,
              name: 'harmonyBridge',
              methodList: ['copyText', 'onPageChange'],
              controller: this.controller
            })
            .width('100%').height('100%')

          if (this.error) {
            Column() {
              Text(this.error).fontSize(16).fontColor('#2c5245')
                .textAlign(TextAlign.Center).margin(24)
              Button('重试').backgroundColor('#175845').onClick(() => {
                this.error = '';
                try {
                  this.controller.refresh();
                } catch (e) {
                  console.error('retry: ' + JSON.stringify(e));
                }
              })
            }
            .width('100%').height('100%').backgroundColor('#F8F7F1')
          }
        }.layoutWeight(1).width('100%')

        Row() {
          ForEach(this.labels, (label: string, i: number) => {
            Button(label).layoutWeight(1)
              .backgroundColor(this.tab === i ? '#175845' : '#E3EEE5')
              .fontColor(this.tab === i ? Color.White : '#175845')
              .margin({ left: 2, right: 2 })
              .onClick(() => {
                this.tab = i;
                AppStorage.setOrCreate('nativeTab', i);
                this.controller.runJavaScript("window.openTab('" + this.pages[i] + "')").catch(() => {});
              })
          })
        }.width('100%').padding(8)
      }
    }.height('100%').width('100%').backgroundColor('#F8F7F1')
      .justifyContent(this.active ? FlexAlign.Start : FlexAlign.Center)
      .padding(this.active ? 0 : 24)
  }
}
