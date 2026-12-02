"""Shot scripts for the two rubric demos. Each one is a real take of the app."""

from recorder import wait_output


async def demo1(t):
    """Demo 1 · Misconception-aware debugging (user need N1, control N3)."""
    page = t.page
    t.kicker = "Demo 1 · Misconception-aware debugging"
    run = page.get_by_role("button", name="Run Code")

    await t.caption("A CS1 student's loop crashes with an IndexError.")
    await t.hold(1600)
    await t.click(run)
    await wait_output(page, "IndexError")
    await t.hold(1100)

    await t.caption("They run it again. Same error.")
    await t.click(run)
    await wait_output(page, "IndexError")
    await t.hold(500)

    # The new timing rule: the offer waits while they are still editing.
    await t.caption("Two in a row is a signal, but they're already typing…")
    line5 = page.locator(".monaco-editor .view-line").nth(4)
    await t.click(line5, ms=450)
    await t.type("# why does it stop after 50?", delay=70)
    await page.wait_for_selector(".offer-waiting")
    await t.caption("…so the coach waits for a pause instead of interrupting.")
    await t.point(page.locator(".offer-waiting"), ms=600)
    await page.wait_for_selector(".debug-offer", timeout=15000)
    await t.hold(900)

    await t.caption("It says why it's offering. Show Hint, Skip, or Later: the student decides.")
    await t.point(page.get_by_role("button", name="Skip"), ms=450)
    await t.hold(350)
    await t.point(page.get_by_role("button", name="Later"), ms=350)
    await t.hold(350)
    await t.click(page.get_by_role("button", name="Show Hint"), ms=400)

    await t.ai_wait(page.wait_for_selector(".debugging-hint", timeout=120000),
                    "AI writing a concept hint")
    await t.caption("It names the misconception. It never edits the student's code.")
    await t.scroll_to(page.locator(".debugging-hint"), block="start")
    await t.hold(3200)

    await t.caption("New: watch the code actually run, step by step.")
    await t.click(page.locator(".trace-launch"))
    await page.wait_for_selector(".trace-panel", timeout=30000)
    await t.scroll_to(page.locator(".trace-panel"))
    await t.click(page.locator(".trace-controls").get_by_role("button", name="Play"), ms=400)
    await t.hold(4600)
    await t.caption("Real execution, not AI: on the last pass i = 5, but valid indexes are 0..4.")
    await t.click(page.get_by_role("button", name="Jump to the problem"), ms=450)
    await t.point(page.locator(".trace-watches li.bad"), ms=500)
    await t.hold(3600)

    await t.caption("The student fixes it themselves.")
    line3 = page.locator(".monaco-editor .view-line").nth(2)
    await t.click(line3, ms=500, pause=120)
    await page.keyboard.press("End")
    for _ in range(2):
        await page.keyboard.press("ArrowLeft")
    await t.hold(300)
    for _ in range(4):
        await page.keyboard.press("Backspace")
        await t.hold(120)
    await t.hold(500)
    await t.click(run)
    await wait_output(page, "50", absent="Traceback")
    await t.hold(900)

    await t.caption("Fixed, and the coach records it in a model the student can see and correct.")
    await t.scroll_to(page.locator(".learner-panel"))
    await t.point(page.locator(".learner-item").first, ms=500)
    await t.hold(3200)
    await t.caption(None)
    await t.hold(600)


async def demo2(t):
    """Demo 2 · Understanding-aware coding assistance (user need N2, control N3)."""
    page = t.page
    t.kicker = "Demo 2 · Understanding-aware coding assistance"

    await t.caption("Task 2: the student got this code from ChatGPT.")
    await t.point(page.locator("#scenario-select"), ms=500)
    await page.select_option("#scenario-select", "t2")
    await t.hold(1600)

    await t.caption("They copy it and paste it straight in, like most students do.")
    await t.click(page.get_by_role("button", name="Copy code"))
    await t.hold(400)
    await t.click(page.locator(".monaco-editor .view-line").nth(1), ms=500)
    await page.keyboard.press("Meta+End")
    await page.keyboard.press("Meta+v")
    await page.wait_for_selector(".offer-waiting", timeout=8000)

    await t.caption("A big paste is a signal, not proof, so it offers a check once they pause.")
    await page.wait_for_selector(".insertion-offer", timeout=15000)
    await t.hold(600)
    why = page.locator(".insertion-offer summary")
    await t.click(why, ms=450)
    await t.hold(2200)
    await t.caption("Optional. They choose to check themselves.")
    await t.click(page.locator(".insertion-offer .insertion-actions button").first, ms=450)

    await t.ai_wait(page.wait_for_selector(".coach-question", timeout=120000),
                    "AI writing a question about this code")
    await t.caption("One specific question about the code they just pasted.")
    await t.scroll_to(page.locator(".understanding-card"), block="start")
    await t.point(page.locator(".coach-question"), ms=500)
    await t.hold(2600)

    await t.caption("This student thinks % divides. P3 made the same mistake in our study.")
    await t.click(page.locator("#student-answer"), ms=450)
    await t.type("because % divides 3 by 2, and 1.5 is not 0", delay=55)
    await t.hold(500)
    await t.click(page.get_by_role("button", name="Submit Answer"), ms=400)

    await t.ai_wait(page.wait_for_selector(".evaluation-feedback", timeout=120000),
                    "AI checking the answer")
    await t.caption("Feedback works one real value through the condition, as participants asked.")
    await t.scroll_to(page.locator(".evaluation-feedback"))
    hint = page.locator(".evaluation-hint summary")
    if await hint.count():
        await t.click(hint, ms=450)
    await t.hold(4200)

    trace_button = page.get_by_role("button", name="Not sure? Trace the code step by step")
    if await trace_button.count():
        await t.caption("Still unsure? Trace the real run.")
        await t.click(trace_button)
        await page.wait_for_selector(".trace-panel", timeout=30000)
        await t.scroll_to(page.locator(".trace-panel"))
        nxt = page.locator(".trace-controls").get_by_role("button", name="Next ▶")
        await t.point(nxt, ms=450)
        for _ in range(8):
            await page.mouse.down()
            await page.mouse.up()
            await t.hold(380)
        await t.caption("number = 3: 3 % 2 is 1, so number % 2 == 0 is False and 3 is skipped.")
        await t.point(page.locator(".trace-watches li").first, ms=450)
        await t.hold(3800)

    follow = page.get_by_role("button", name="Try Follow-Up Question")
    if await follow.count():
        await t.caption("Now an adaptive follow-up, aimed at the part they missed.")
        await t.click(follow)
        await t.hold(800)
        await t.scroll_to(page.locator(".coach-question"))
        await t.hold(2200)
        question = await page.locator(".coach-question p").inner_text()
        await t.click(page.locator("#student-answer"), ms=400)
        await t.type(answer_for(question), delay=22)
        await t.click(page.get_by_role("button", name="Submit Answer"), ms=400)
        await t.ai_wait(page.wait_for_selector(".evaluation-feedback", timeout=120000),
                        "AI checking the answer")
        await t.scroll_to(page.locator(".evaluation-feedback"))
        verdict = await page.locator(".evaluation-feedback .evaluation-header strong").inner_text()
        if "Correct" in verdict:
            await t.caption("Now they can explain it in their own words, not just get output that runs.")
        else:
            await t.caption("Still partial, so it keeps going: up to 3 questions, and Skip is always there.")
        await t.hold(3200)

    await t.caption("The coach's model updates. The student can see it, and correct it.")
    await t.scroll_to(page.locator(".learner-panel"))
    await t.hold(3200)
    await t.caption(None)
    await t.hold(600)


def answer_for(question):
    """A correct student explanation for whichever value the follow-up names."""
    import re

    numbers = [int(n) for n in re.findall(r"\b(\d+)\b", question) if int(n) not in (0, 2)]
    n = numbers[0] if numbers else 3
    if n % 2:
        return (f"% gives the remainder, not the division. {n} % 2 is 1 because 2 goes into {n} "
                f"with 1 left over. 1 is not 0, so the condition is False and {n} is skipped.")
    return (f"% gives the remainder, not the division. {n} % 2 is 0 because 2 goes into {n} "
            f"exactly with nothing left over, so the condition is True and {n} is added to total.")


DEMOS = {"demo1": demo1, "demo2": demo2}
