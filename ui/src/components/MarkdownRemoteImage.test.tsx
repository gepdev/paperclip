// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../context/ThemeContext";
import { MarkdownBody } from "./MarkdownBody";
import { remoteImageHost } from "./MarkdownRemoteImage";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

function render(markdown: string, props: Partial<React.ComponentProps<typeof MarkdownBody>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <MarkdownBody {...props}>{markdown}</MarkdownBody>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("remoteImageHost", () => {
  it("names the host of an image on another origin", () => {
    expect(remoteImageHost("https://tracker.invalid/pixel.png?task=1")).toBe("tracker.invalid");
    expect(remoteImageHost("//tracker.invalid/pixel.png")).toBe("tracker.invalid");
    expect(remoteImageHost("http://tracker.invalid:8080/a.png")).toBe("tracker.invalid:8080");
  });

  it("treats the board's own images as local", () => {
    expect(remoteImageHost("/api/attachments/abc/content")).toBeNull();
    expect(remoteImageHost("images/chart.png")).toBeNull();
    expect(remoteImageHost(`${window.location.origin}/api/assets/abc/content`)).toBeNull();
    expect(remoteImageHost("data:image/png;base64,AAAA")).toBeNull();
    expect(remoteImageHost("blob:https://tracker.invalid/1b2c")).toBeNull();
    expect(remoteImageHost("")).toBeNull();
    expect(remoteImageHost(undefined)).toBeNull();
  });

  it("treats the same host on another port or scheme as remote", () => {
    const { protocol, hostname } = window.location;
    expect(remoteImageHost(`${protocol}//${hostname}:8765/pixel.png`)).toBe(`${hostname}:8765`);
  });
});

describe("remote images in markdown", () => {
  it("does not render a remote image until the person asks for it", () => {
    const view = render("Before ![Build chart](https://tracker.invalid/first.png) after");

    expect(view.querySelector("img")).toBeNull();
    const control = view.querySelector<HTMLButtonElement>("button[data-markdown-remote-image]");
    expect(control).not.toBeNull();
    expect(control!.textContent).toContain("Load image from tracker.invalid");
    expect(control!.textContent).toContain("Build chart");
    expect(control!.title).toBe("https://tracker.invalid/first.png");
    expect(control!.getAttribute("aria-label")).toBe("Load image from tracker.invalid: Build chart");
    expect(view.innerHTML).not.toContain('src="https://tracker.invalid');

    act(() => control!.click());

    const image = view.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://tracker.invalid/first.png");
    expect(image?.getAttribute("alt")).toBe("Build chart");
    expect(view.querySelector("button[data-markdown-remote-image]")).toBeNull();
  });

  it("loads only the image that was asked for", () => {
    const view = render(
      "![one](https://tracker.invalid/one.png)\n\n![two](https://other.invalid/two.png)",
    );
    const controls = view.querySelectorAll<HTMLButtonElement>("button[data-markdown-remote-image]");
    expect(controls).toHaveLength(2);

    act(() => controls[1]!.click());

    expect(view.querySelectorAll("img")).toHaveLength(1);
    expect(view.querySelector("img")?.getAttribute("src")).toBe("https://other.invalid/two.png");
    expect(view.querySelectorAll("button[data-markdown-remote-image]")).toHaveLength(1);
  });

  it("keeps a loaded image loaded when the content mounts again", () => {
    const first = render("![kept](https://tracker.invalid/kept.png)");
    act(() => first.querySelector<HTMLButtonElement>("button[data-markdown-remote-image]")!.click());
    act(() => root?.unmount());
    first.remove();

    const second = render("![kept](https://tracker.invalid/kept.png)");
    expect(second.querySelector("img")?.getAttribute("src")).toBe("https://tracker.invalid/kept.png");
  });

  it("renders the board's own images at once", () => {
    const view = render("![local](/api/attachments/test/content)");
    expect(view.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/test/content");
    expect(view.querySelector("button[data-markdown-remote-image]")).toBeNull();
  });

  it("holds back an image that a resolver points at another origin", () => {
    const view = render("![proof](images/proof.png)", {
      resolveImageSrc: (src) => `https://cdn.invalid/${src}`,
    });
    expect(view.querySelector("img")).toBeNull();
    expect(view.querySelector("button[data-markdown-remote-image]")?.textContent)
      .toContain("Load image from cdn.invalid");
  });

  it("does not open the image or follow a surrounding link when the control is used", () => {
    const onImageClick = vi.fn();
    const onOuterClick = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <QueryClientProvider client={new QueryClient()}>
          <ThemeProvider>
            <div onClick={onOuterClick}>
              <MarkdownBody onImageClick={onImageClick}>
                {"![shot](https://tracker.invalid/shot.png)"}
              </MarkdownBody>
            </div>
          </ThemeProvider>
        </QueryClientProvider>,
      );
    });

    act(() => container!.querySelector<HTMLButtonElement>("button[data-markdown-remote-image]")!.click());

    expect(onImageClick).not.toHaveBeenCalled();
    expect(onOuterClick).not.toHaveBeenCalled();
    const image = container.querySelector("img")!;
    expect(image.getAttribute("role")).toBe("button");
    expect(document.activeElement).toBe(image);

    act(() => image.click());
    expect(onImageClick).toHaveBeenCalledWith("https://tracker.invalid/shot.png", image);
  });
});
