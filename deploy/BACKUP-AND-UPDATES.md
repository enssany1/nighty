# Backups, restores and updates

## Backups

A backup holds the whole database and every attachment, including the key that encrypts stored secrets
such as single sign-on settings. Each backup is a folder in `/opt/nighty/backups/` named by its UTC time:

```
/opt/nighty/backups/20261118T013000Z/
  database.dump          PostgreSQL custom-format dump
  attachments.tar.gz     attachments and the secrets key
  VERSION                the Nighty version that made it
  SHA256SUMS             checksums, checked before a restore
```

- **Daily**: `/etc/cron.d/nighty-backup` runs at 01:30 and keeps the last 14. The log is `/var/log/nighty-backup.log`.
- **Now**: `sudo /opt/nighty/backup.sh` (add `--keep 30` to keep more).
- **Before every update**: the update script backs up first.

Backups stay on the same server until you copy them elsewhere. Copy the backups folder to your backup system
every day, for example with your existing file backup agent or:

```bash
rsync -a --delete /opt/nighty/backups/ backup-server:/backups/nighty/
```

Treat backups as confidential: they contain all handover records and the secrets key.

## Restore

Restoring replaces **all** current data with the backup; anything entered after it is lost.

```bash
sudo /opt/nighty/restore.sh /opt/nighty/backups/20261118T013000Z
```

The script checks the backup's checksums, asks you to type RESTORE, stops Nighty, restores the database and
attachments, and starts Nighty again. Restore a backup with the same Nighty version that made it (see its
VERSION file); update to that version first if they differ.

**Restore test**: once a quarter, restore the latest backup on a separate test server installed from the
same version, sign in, and open a recent operational day.

## Updates

```bash
sudo /opt/nighty/update.sh            # the latest release on GitHub
sudo /opt/nighty/update.sh 2.1.0      # a specific release
sudo /opt/nighty/update.sh --from /path/to/nighty-source   # a copy already on the server, no internet needed
```

The update script:

1. downloads the release (or uses the folder you give it) and refuses a version older than the one installed;
2. backs up the database and attachments;
3. gets the new images (from GitHub's container registry, or builds them from the source if it cannot) and starts
   the new version (the database is upgraded automatically);
4. waits until everything is healthy.

If the new version does not become healthy, the script puts the previous version and the backup from step 2 back
by itself and saves the error log as `failed-update.log` in that backup folder.

People are signed out briefly during an update; plan it outside a handover.
