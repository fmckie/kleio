// About, in Settings: which Kleio this is. The maker's page (AboutColophon.tsx),
// with the version read here.

import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import bungee from "./assets/fonts/Bungee-OFL.txt?raw";
import mukta from "./assets/fonts/MuktaMalar-OFL.txt?raw";
import alagard from "./assets/fonts/Alagard-CREDIT.txt?raw";
import { AboutColophon } from "./AboutColophon";
import "./refined/settings-more.css";

export function AboutPage(): React.ReactElement {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    async function load(): Promise<void> {
      try {
        const v = await getVersion();
        if (live) setVersion(v);
      } catch {
        // Outside the desktop app (a browser preview) there's no version to show.
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="rf-more">
      <AboutColophon version={version} />
      <details className="ab-notices rf-more-fold">
        <summary>Personal devices and privacy</summary>
        <p>
          Your host Mac keeps chats, projects, settings and device records. Only pair devices you
          control. Admin devices can run commands and access files and accounts such as GitHub as
          you. Tasks may continue after you disconnect.
        </p>
        <p>
          The n0 relay can see IP addresses and connection times, not encrypted chat content. Your
          chosen AI receives prompts, relevant memories and task context, which can include files.
          Connected services receive the data needed for their tools. Optional two-way voice sends
          audio and context to OpenAI. Provider terms, charges, retention and processing locations
          vary.
        </p>
        <p>
          Review memories in Settings → Kleio. Revoke lost devices in Devices. Revocation blocks
          future access, not earlier downloads, external posts, provider records, backups or host
          history. Removing the app does not remove the host or its data.
        </p>
      </details>
      <details className="ab-notices rf-more-fold">
        <summary>Font and QR code licences</summary>
        <div>{alagard}</div>
        <div>{bungee}</div>
        <div>{mukta}</div>
        <div>{`QR Code generator — MIT License
Copyright (c) Project Nayuki

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`}</div>
      </details>
    </div>
  );
}
