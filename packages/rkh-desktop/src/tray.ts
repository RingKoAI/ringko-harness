import { Menu, Tray, nativeImage } from 'electron'
import { trayMenuTemplate, trayTooltip, type TrayActions, type TrayState } from './tray-menu.ts'

/** Handle for updating and tearing down the tray entry. */
export interface TrayController {
  /** Re-render the tooltip and menu for a new state. */
  update: (state: TrayState) => void
  /** Remove the icon from the notification area. */
  destroy: () => void
}

/**
 * Preferred pixel size of the tray image per platform.
 *
 * macOS draws tray images at 16 points, while the Windows shell scales the
 * small-icon slot and stays sharp when given the 2x asset.
 */
function trayImageSize(platform: NodeJS.Platform): number {
  return platform === 'darwin' ? 16 : 32
}

/**
 * Create the system tray entry.
 *
 * @param iconPath raster icon to display.
 * @param actions callbacks the menu delegates to.
 * @returns the controller, or undefined when the image cannot be loaded.
 */
export function createTray(iconPath: string, actions: TrayActions): TrayController | undefined {
  const source = nativeImage.createFromPath(iconPath)
  if (source.isEmpty()) return undefined
  const size = trayImageSize(process.platform)
  const image = source.getSize().width === size ? source : source.resize({ width: size, height: size })
  if (image.isEmpty()) return undefined
  const tray = new Tray(image)
  tray.setToolTip('RingKo')
  // On macOS a left click opens the context menu, so toggling there would fire
  // twice; Windows and Linux expect a click on the icon to open the window.
  if (process.platform !== 'darwin') tray.on('click', () => actions.toggleWindow())
  const controller: TrayController = {
    update: (state: TrayState) => {
      if (tray.isDestroyed()) return
      tray.setToolTip(trayTooltip(state))
      tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(state, actions)))
    },
    destroy: () => {
      if (!tray.isDestroyed()) tray.destroy()
    },
  }
  return controller
}