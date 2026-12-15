"use strict";

import { ipcMain, BrowserWindow, dialog } from "electron";

/**
 * 图文笔记链路专用 IPC（新增，独立于 ipcMain.js 中的单图封面选择）。
 * 在主进程初始化时调用 registerImageNoteIpc() 一次即可。
 */
export function registerImageNoteIpc() {
  ipcMain.handle("dialog:openImageFiles", async (event) => {
    const result = await dialog.showOpenDialog(
      BrowserWindow.fromWebContents(event.sender),
      {
        properties: ["openFile", "multiSelections"],
        filters: [
          {
            name: "Image",
            extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp"],
          },
        ],
      }
    );
    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return [];
    }
    return result.filePaths;
  });
}
