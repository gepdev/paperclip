import { expect, test } from "@playwright/test";

test("pin a project from the Projects list and open it from its sidebar row", async ({ page, request }) => {
  const createdCompany = await request.post("/api/companies", { data: { name: "Project pinning" } });
  expect(createdCompany.ok()).toBe(true);
  const company = await createdCompany.json();
  const projectName = "Customer onboarding";
  const createdProject = await request.post(`/api/companies/${company.id}/projects`, {
    data: { name: projectName },
  });
  expect(createdProject.ok()).toBe(true);
  const project = await createdProject.json();

  const projectsPath = `/${company.issuePrefix}/projects`;
  await page.goto(projectsPath);
  const main = page.getByRole("main");
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  const projectLink = nav.getByRole("link", { name: projectName, exact: true });
  await main.getByRole("button", { name: `Pin ${projectName}`, exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === projectsPath);
  await expect(projectLink).toBeVisible();

  await page.reload();
  const label = projectLink.locator("[data-cell-marquee]");
  const idleWidth = await label.evaluate((element) => element.getBoundingClientRect().width);
  await projectLink.hover();
  await expect.poll(() => label.evaluate((element) => element.getBoundingClientRect().width)).toBeLessThan(idleWidth);

  await projectLink.click();
  await expect(page).toHaveURL((url) => url.pathname === `/${company.issuePrefix}/projects/${project.urlKey}/issues`);

  await page.goto(projectsPath);
  await main.getByRole("button", { name: `Unpin ${projectName}`, exact: true }).click();
  await expect(nav.getByRole("button", { name: `Reorder pinned ${projectName}`, exact: true })).toHaveCount(0);
});
