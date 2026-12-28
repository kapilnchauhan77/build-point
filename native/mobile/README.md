# Build Point on a phone

The optional `build-point-mobile` process serves one invited thread per browser session. The pages use HTML forms and CSS. The server and guest permission checks run in Blood on the computer that owns the project.

## Open an invitation

1. In Build Point on the host, create a named Viewer or Contributor invitation for the thread you want to share. Send its **64-character token** privately to the intended guest.
2. Start `build-point-mobile` in the foreground on that computer, using the same local account and app profile as Build Point. Leave it running while the guest is connected.
3. On the phone, use a trusted SSH client and an existing authorized account on the host. Verify the host key. Configure a local TCP forward from `127.0.0.1:6779` on the phone to `127.0.0.1:6779` on the host. An OpenSSH client can use the following command with its existing host alias in place of `YOUR_HOST`.

   ```sh
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:6779:127.0.0.1:6779 YOUR_HOST
   ```

4. Keep the tunnel open. In the phone browser, open [Build Point](http://127.0.0.1:6779/mobile/) and paste the token into the invitation field. Keep tokens out of addresses, command arguments and screenshots.
5. Use **Sign out** when finished and close the SSH tunnel. On the host, press Ctrl+C to stop the server. Revoke the invitation in Build Point when access should end.

The mobile service listens only on IPv4 loopback. Both addresses and both port numbers must match the example. HTTP is local to each endpoint and SSH protects the traffic between the two devices. Use only trusted devices and local services. Keep the port private and avoid public proxies, LAN listeners, gateway forwarding and router port mappings.

SSH account permissions and thread permissions are separate. A normal shell login can provide broader access to the host. Only give a guest an SSH route you already trust them to use. A dedicated account restricted to this single local forward can keep the scope narrower.

## Read and reply

The newest messages appear first. The live view refreshes every 12 seconds. **Pause** holds the page still. **Show older messages** opens the preceding page. **Resume live** returns to the latest messages.

A viewer can read only. A contributor can choose **Write a message** to open a separate composer that does not refresh while typing. Each message can contain up to 16 KiB in UTF-8. When the host allows it, the contributor can select Review, Navigator or both for a read-only local check. Leaving both unchecked sends just the message.

The host must have `build-point-worker` and `build-point-core` installed beside `build-point-mobile` for local agent replies. If a worker cannot start, the message and queued job remain saved. The host can start the worker from the app.

## Access and troubleshooting

- The opaque, HTTP-only session cookie expires after 15 minutes. Signing out or stopping the server invalidates the session. A still-valid invitation can be used to sign in again. Every read and post checks the grant against the host database.
- After eight unsuccessful sign-ins in a minute, wait one minute before retrying. If a form is stale, return to the thread and reopen the composer.
- If the page does not open, check that the foreground process and SSH tunnel are running. Open [the health check](http://127.0.0.1:6779/health) in the phone browser. A working tunnel displays `ok` without accessing the profile.
- The default host profile is `~/.local/share/build-point-native`. For a custom profile, set `BUILD_POINT_HOME` to the same absolute directory used by the desktop app.

## Build and verify

From the native workspace, place the executable alongside its companion binaries.

```sh
blood build mobile.main --release -o build-point-mobile
blood test --engine native --release --guard -k 'Mobile '
blood lint mobile
```

The tests use disposable profiles and an ephemeral loopback socket. They do not require SSH credentials, an active provider login or a running desktop app.

To check an installed trio of binaries, stop any existing mobile process on port 6779 and run the following from the native workspace with Python 3.9 or later.

```sh
python3 -I -B mobile/tests/smoke.py /absolute/path/to/bin
```

This test starts and stops its own loopback server. It creates two temporary invitations, reads and posts through separate sessions, verifies offline replies from Review and Navigator, and checks replay handling, revocation and sign-out. Python is only used by this test.
