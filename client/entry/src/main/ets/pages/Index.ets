import webview from '@ohos.web.webview';

@Entry
@Component
struct Index {
  @State address: string = 'http://';
  @State active: boolean = false;
  @State message: string = '';
  @State tab: number = 0;
  controller: webview.WebviewController = new webview.WebviewController();
  labels: string[] = ['个人选餐', '多人选餐', '健康管理'];
  pages: string[] = ['personal', 'group', 'health'];

  build() {
    Column() {
      if (!this.active) {
        Text('今天吃啥').fontSize(34).fontWeight(FontWeight.Bold).fontColor('#175845')
        Text('连接同一局域网中的课程服务器').margin(16)
        TextInput({ text: this.address, placeholder: 'http://电脑地址:8000' })
          .onChange((value: string) => { this.address = value.trim() })
        Button('进入应用').backgroundColor('#175845').margin(20).onClick(() => {
          if (/^https?:\/\/[\w.-]+(:\d+)?\/?$/.test(this.address)) {
            this.message = '';
            this.active = true;
          } else {
            this.message = '请填写完整的服务器地址';
          }
        })
        Text(this.message).fontColor('#A14622')
      } else {
        Row() {
          Button('切换服务').onClick(() => { this.active = false; this.tab = 0 })
          Button('重新加载').onClick(() => { this.controller.refresh(); this.tab = 0 })
        }.width('100%').justifyContent(FlexAlign.SpaceBetween)
        Web({ src: this.address, controller: this.controller })
          .javaScriptAccess(true).domStorageAccess(true).layoutWeight(1).width('100%')
          .onPageEnd(() => {
            this.controller.runJavaScript("document.querySelector('nav').hidden=true;document.querySelector('nav').style.display='none'");
          })
        Row() {
          ForEach(this.labels, (label: string, i: number) => {
            Button(label).layoutWeight(1).backgroundColor(this.tab === i ? '#175845' : '#E3EEE5')
              .fontColor(this.tab === i ? Color.White : '#175845')
              .onClick(() => {
                this.tab = i;
                this.controller.runJavaScript("window.openTab('" + this.pages[i] + "')");
              })
          })
        }.width('100%').padding(8)
      }
    }.height('100%').width('100%').backgroundColor('#F8F7F1')
      .justifyContent(FlexAlign.Center).padding(this.active ? 0 : 24)
  }
}
