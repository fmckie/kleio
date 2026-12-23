# Security

Kleio can read files and run commands on your Mac, and it holds the keys to your AI accounts. Security
reports are taken seriously.

## Report a problem privately

**Please don't open a public issue.** Use
[GitHub's private report form](https://github.com/fmckie/kleio/security/advisories/new) instead. Only
you and the people who look after Kleio can see it.

It helps to include:

- what someone could do with it, and what they'd need first, such as a paired device or a project you
  open
- the steps to make it happen
- your Kleio version, your macOS version and how your devices are connected

Leave out real API keys, pairing codes and private chats.

Kleio is looked after by one person. The aim is to reply within 7 days and to keep you posted until
it's fixed. You'll be credited when the fix is published, unless you'd rather not be.

## Which versions get fixes

Only the [latest release](https://github.com/fmckie/kleio/releases/latest). If your devices connect to
another Mac, update Kleio on that Mac too.

## What counts

- getting into a Kleio host without being paired, or keeping access after being removed
- a paired device doing more than it was allowed to
- reading or changing what travels between your devices
- getting at saved keys, sign-ins, chats or files
- a web page, a file or a project making Kleio do something you didn't allow
- a fake or altered update being accepted

## What doesn't

- Kleio running a command that you allowed. Its checks for risky commands are safeguards, not a
  sandbox. It works as you, with your access.
- anything that needs someone to control your Mac or your account already
- a device you paired as an admin using its admin access
- problems inside an AI provider's own service. Please report those to the provider.
