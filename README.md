# Vault Downloader for OnlyFans

A Chrome extension that lets OnlyFans **creators** download all their uploaded vault content, organized by list name and media type.

## Features

- **Scan Vault** — Detects all your vault lists and media counts
- **Select Lists** — Choose which lists to download
- **Media Type Filter** — Filter by photos, videos, or audio
- **Organized Downloads** — Files saved in `OnlyFans_Vault/{ListName}/{photos|videos|audio}/` folders
- **Progress Tracking** — Real-time download progress with file count and speed
- **Stop/Resume** — Cancel downloads at any time

## Installation

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top right)
3. Click **Load unpacked**
4. Select the `of-vault-downloader` folder
5. The extension icon will appear in your toolbar

## Usage

1. Navigate to **onlyfans.com** and log in to your creator account
2. Go to your **Vault** page (browse around so the extension can capture auth headers)
3. Click the **Vault Downloader** extension icon
4. Click **Scan Vault** to discover your lists
5. Select the lists and media types you want
6. Click **Download Selected**
7. Files will be saved to your Downloads folder under `OnlyFans_Vault/`

## File Organization

```
Downloads/
  OnlyFans_Vault/
    My_List_Name/
      photos/
        2024-01-15_12345.jpg
        2024-01-16_12346.png
      videos/
        2024-01-15_12347.mp4
      audio/
        2024-01-17_12348.mp3
    Another_List/
      photos/
        ...
```

## Important Notes

- This extension is for **creators** to download their **own** content
- You must be logged in to your OnlyFans creator account
- Visit your vault page first so the extension can capture the necessary auth headers
- DRM-protected content cannot be downloaded
- Large vaults may take some time to scan and download

## Disclaimer

This tool is intended for personal backup of your own content. Please respect OnlyFans' terms of service.
