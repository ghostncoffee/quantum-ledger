// One program for both: the server starts the Discord bot by running itself again with --bot.
// Each side is only loaded when needed, so a server without a bot never touches discord.js.
if (process.argv.includes('--bot')) {
  void import('./bot');
} else {
  void import('./server');
}
