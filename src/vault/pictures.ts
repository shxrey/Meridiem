import type { App, TFile } from 'obsidian';
import { clockTime, localDay } from '../core/dates';
import {
  HEAD_BYTES,
  MAX_PICTURE_BYTES,
  claimsPicture,
  insertPictures,
  pictureName,
  pictureType,
  type Picture,
} from '../core/pictures';
import { isActiveSvg } from '../core/svg';
import type { MeridiemSettings } from '../types';
import type { DailyNotes } from './notes';

export interface AddedPictures {
  /** Why some of them weren't added. */
  problems: string[];
  /** Saved, but the note couldn't be given a link to them. */
  unlinked: TFile[];
}

interface PictureHost {
  settings: () => MeridiemSettings;
  /** Whether a photo can be drawn. A file can start like one and still have nothing to show. */
  opens: (photo: Blob) => Promise<boolean>;
  /** Makes a JPEG of a photo Obsidian can't show, or `null` when it isn't one. */
  convert: (file: Blob) => Promise<Blob | null>;
  /** Changes a note where it is being edited. `false` when it isn't open anywhere. */
  edit: (note: TFile, change: (text: string) => string) => boolean;
}

/** Finds the pictures a note links to, and saves new ones. */
export class PictureFiles {
  private last: Promise<unknown> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly app: App,
    private readonly notes: DailyNotes,
    private readonly host: PictureHost,
  ) {}

  /** The file a picture is in, or `null` when it is on the web or gone. */
  find({ target, web }: Picture, notePath: string): TFile | null {
    return web ? null : this.app.metadataCache.getFirstLinkpathDest(target, notePath);
  }

  /** Saves files one by one, and only then links the ones that made it. Batches wait for each other. */
  add(note: TFile, files: readonly File[]): Promise<AddedPictures> {
    const batch = this.last.then(async () => {
      const problems: string[] = [];
      const saved: TFile[] = [];
      for (const file of files) {
        if (this.stopped) break;
        const result = await this.save(note, file);
        if (typeof result === 'string') problems.push(result);
        else saved.push(result);
      }
      return { problems, unlinked: (await this.link(note, saved)) ? [] : saved };
    });
    this.last = batch;
    return batch;
  }

  /** Links photos that are in the vault, and says whether that worked. */
  async link(note: TFile, photos: readonly TFile[]): Promise<boolean> {
    if (photos.length === 0) return true;
    try {
      const { fileManager, vault } = this.app;
      const links = photos.map((photo) =>
        fileManager.generateMarkdownLink(photo, note.path).replace(/^!?/, '!'),
      );
      const insert = (text: string): string => insertPictures(text, links);
      if (!this.host.edit(note, insert)) await vault.process(note, insert);
      return true;
    } catch (error) {
      console.error('Meridiem: could not link photos in', note.path, error);
      return false;
    }
  }

  /** The plugin is turned off: finishes the photo it is at and links what it has. */
  stop(): void {
    this.stopped = true;
  }

  /** Resolves with the new file, or with why there isn't one. */
  private async save(note: TFile, file: File): Promise<TFile | string> {
    const name = file.name ? `“${file.name}”` : 'That file';
    if (file.size > MAX_PICTURE_BYTES) return `${name} is over 50 MB.`;
    try {
      const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
      const type = pictureType(head);
      if (type === 'svg' && isActiveSvg(await file.text())) {
        return `${name} has scripts in it. Save it as a PNG and try again.`;
      }
      const photo = type ? await this.whole(file, type) : await this.host.convert(file);
      if (!photo) {
        return claimsPicture(file)
          ? `${name} can't be opened here. Save it as a JPEG or PNG and try again.`
          : `${name} isn't a photo.`;
      }
      const now = new Date();
      const day = this.notes.dateOf(note) ?? localDay(now);
      const path = await this.freePath(note, pictureName(file.name, day, clockTime(now), type ?? 'jpg'));
      return await this.app.vault.createBinary(path, await photo.arrayBuffer());
    } catch (error) {
      console.error('Meridiem: could not save a photo', error);
      return `${name} couldn't be saved. Check the photo folder in settings.`;
    }
  }

  private async whole(file: File, type: string): Promise<File | null> {
    // Only a drawing is taken at its word about what it is.
    const mime = type === 'svg' ? 'image/svg+xml' : '';
    return (await this.host.opens(new Blob([file], { type: mime }))) ? file : null;
  }

  private async freePath(note: TFile, name: string): Promise<string> {
    const { photoFolder } = this.host.settings();
    if (!photoFolder) return this.app.fileManager.getAvailablePathForAttachment(name, note.path);
    const wanted = `${photoFolder}/${name}`;
    await this.notes.ensureFolders(wanted);
    let path = wanted;
    for (let copy = 2; await this.app.vault.adapter.exists(path); copy += 1) {
      path = wanted.replace(/\.\w+$/, `-${copy}$&`);
    }
    return path;
  }
}
