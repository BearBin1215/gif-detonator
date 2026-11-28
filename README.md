# GIF 加速起爆器

https://gif-detonator.pages.dev/

纯前端单页应用，循环播放 GIF 动图并随时间加速，末尾接核爆。

## 开发

```bash
npm install
npm run dev
```

## 构建与使用

```bash
npm run build
```

## 浏览器要求

GIF 解码使用浏览器原生 [ImageDecoder](https://developer.mozilla.org/en-US/docs/Web/API/ImageDecoder)，支持 **Chrome / Edge / Firefox**，不管 <ruby>Safari<rp>（</rp><rt>新时代 IE</rt><rp>）</rp></ruby> 死活。
